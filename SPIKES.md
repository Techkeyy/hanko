# Hanko feasibility spike (2026-11-30)

Evidence: other fest repos (cloned and read), the QoreX docs page https://docs.qorechain.io/qorex/dapp-integration, live read-only calls (`spike/rpc-check.mjs`), and a Node smoke test (`spike/smoke.mjs`). No tx sent, no key used, no faucet request.
Repos: [Countersign](https://github.com/ayush-ranjan-official/Countersign), [qredit](https://github.com/AncungAulia/qredit), [lockstep](https://github.com/goat-dev8/lockstep), [mizuhiki](https://github.com/xaorao/mizuhiki), [Whisper](https://github.com/Investorquab/Whisper).

| # | Item | Verdict |
|---|------|---------|
| 1 | Connect QoreX, get 0x + qor1 | WORKS |
| 2 | signArbitrary, ML-DSA-87 half | WORKS (needs extension >= 0.4.0 / app >= 1.2.1) |
| 3 | EVM tx from QoreX, window | WORKS WITH CAVEAT (auto per-tx window; deploy not from browser) |
| 4 | Register ML-KEM key from the browser | BLOCKED via QoreX (fallback below) |
| 5 | QoreSeal in the browser | WORKS |
| 6 | pqcKeyStatus / pqcVerify | WORKS |
| 7 | Faucet | WORKS WITH CAVEAT (owner step, dashboard sign-in) |

## 1. Connect QoreX
Packages: `@qorechain/qorex-rainbowkit@0.1.0`, `@qorechain/evm@0.14.0`, `@rainbow-me/rainbowkit@2.2.11`, `wagmi@^2.19.5` (npm latest is 3.x; Countersign uses 2.x, use 2.x), `viem@~2.53.1`.
```ts
import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import { injectedWallet } from "@rainbow-me/rainbowkit/wallets";
import { qorechainTestnet } from "@qorechain/evm";
import { qorexWallet, getQorexEip1193Provider } from "@qorechain/qorex-rainbowkit";
const connectors = connectorsForWallets([{ groupName: "Recommended",
  wallets: [() => qorexWallet({ pollAccountsOnFocus: true }), injectedWallet] }],
  { appName: "Hanko", projectId: "unused" });
export const config = createConfig({ chains: [qorechainTestnet], connectors, transports: { [qorechainTestnet.id]: http() } });
```
qor1 address: `await window.qorex.native.enable("qorechain-diana"); const key = await native.getKey("qorechain-diana"); key.bech32Address`. EVM address: wagmi `useAccount`, or `toEvmAddress(qor1)` from `@qorechain/evm`. QoreX announces via EIP-6963 (rdns `network.qore.qorex`), never `window.ethereum`.
Caveat: only coin-60 (Ethereum-style) QoreX accounts can send EVM txs; coin-118 accounts get error 4100. Detect coin 118 with `RIPEMD160(SHA256(pubKey)) == evm address`.
Source: Countersign `app/src/wagmi.ts`, `app/src/lib/qorex.ts`.

## 2. signArbitrary
Call the native provider directly (the 0.1.0 connector packages still refuse it):
```ts
const sig = await window.qorex.native.signArbitrary("qorechain-diana", qor1, data); // data: ASCII string, 1-4096 bytes, must not start with "qorechain-"
const mlDsa = sig.pq.signature; // base64, 4627 bytes decoded; sig.signatureType = "ml-dsa-87-hybrid"; sig.classical is the secp256k1 half
```
Check `native.capabilities.includes("signArbitrary")` first. Signed bytes confirmed: `"qorechain-msg-v1|" + "qorechain-diana" + "|" + data`; nativeChainId is `"qorechain-diana"` (docs page, and Countersign spike S-2, which verified a real QoreX signature through `pqcVerify` on testnet: `docs/spikes/s2-qorex-signArbitrary.json`). Contract side: Countersign `contracts/src/Countersign.sol` (`domainPrefix`, `_requirePqSignature`). A fresh account has no registered ML-DSA key until its first tx from QoreX.

## 3. EVM tx and window
`useWalletClient().writeContract(...)` through the QoreX connector (Countersign `app/src/lib/tx.ts`: `simulateContract` then `writeContract`). The user does NOT need to open a window first: per the docs, when no window covers a tx QoreX "opens one for exactly that transaction", limited to the contracts it calls (where the network supports it; otherwise it asks again before an unlimited window). A dApp cannot open a window itself: window open/close and key registration are wallet-only and refused over `signAndBroadcast`. QoreX's manual window card has no allowed-targets field. Contract deployment: docs silent; chain rule is that scoped windows refuse creation (Countersign CLAUDE.md), so deploy from a script/CLI with an unscoped window (Foundry template `pnpm window`).
Caveat: Countersign's live QoreX EVM-send test was still a checklist item, and qredit (QoreX 0.4.3) said QoreX could not send EVM. Treat as docs-confirmed, not independently proven; test early with a real QoreX. Fallback: test wallet with a CLI/SDK-opened scoped window (`openEvmWindowMsg`, `@qorechain/sdk@0.14.0`), as Mizuhiki and qredit do.

## 4. ML-KEM key registration from the browser: BLOCKED via QoreX
Evidence: lockstep `docs/EVIDENCE.md` ("QoreX v0.4.5 refuses MsgRegisterKEMKey from any website ... managed by the wallet itself", no KEM screen) and the QoreX docs page (wallet-only list covers encryption-key registration). Lockstep registered its three members with the SDK local signer (`@qorechain/sdk` `EthNativeSigner`, `msg.pqc.registerKemKey`, 40,000 uqor each). Mizuhiki registers in the browser only because it holds its own derived account (mnemonic in the page; `registerKemKey` in `packages/chain/src/keys.ts`), not QoreX. Whisper registered via a script (`contracts/script/register-kem.ts`) and otherwise publishes keys in its own contract (`WhisperMailbox.publishKey`). Lockstep's web app binds a page-generated KEM key to the member by storing `keccak256(key)` in the vault contract (`registerCard`, ML-DSA-signed).
Message builder (qoreseal): `buildRegisterKemKeyMessage({sender, mlkemPublicKey})`, type URL `/qorechain.pqc.v1.MsgRegisterKEMKey`.
Read works from the browser (REST sends `Access-Control-Allow-Origin: *`, verified): `GET https://api-testnet.qore.host/qorechain/pqc/v1/kem/<qor1>` returns `{found, key:{algorithm_name:"mlkem1024", public_key(b64), registered_height}}`; `fetchKemKey` from `@qorechain/qoreseal/network` wraps it. Verified live on a Lockstep member (`spike/rpc-check.mjs`).
**Recommended Hanko fallback:** keyholder setup generates the keypair in the browser and publishes the public key (1568 B, plus X25519 32 B if hybrid) in a Hanko contract call sent by QoreX, bound by a `signArbitrary` ML-DSA signature over a `hanko:v1:kem:<keccak(pk)>` string, verified with pqcVerify as in Countersign. Senders read keys from the contract. Native registry registration is an optional extra (script/CLI, owner action).

## 5. QoreSeal in the browser: WORKS
`@qorechain/qoreseal@0.1.0` (Apache-2.0): pure JS on `@noble/*`, no WASM, no Node-only deps. A Vite 5 build importing `seal/open/generateSealKeys/recipientOf`, `/network` and `shamir-secret-sharing` bundled to 88 kB (33 kB gzip), zero `WebAssembly` references (`spike/bundle-check`; only a harmless rollup comment warning from `@scure/base`). Lockstep and Mizuhiki ship it in browser apps.
```ts
import { generateSealKeys, recipientOf, seal, open } from "@qorechain/qoreseal";
const keys = generateSealKeys(); // {seed, mlkemPublicKey(1568), mlkemSecretKey(3168), x25519PublicKey, x25519SecretKey}
const env = seal({ chainId: "qorechain-diana", purpose: "hanko-share-v1", recipients: [recipientOf(keys)], plaintext, aad });
const pt = open({ chainId: "qorechain-diana", purpose: "hanko-share-v1", envelope: env, keys, aad });
```
Important: the default mode is hybrid and needs each recipient's X25519 public key, which the native KEM registry does not hold. Use `mode: "mlkem"` on seal (open detects it) or publish the X25519 key beside the KEM key in our contract. MAX_RECIPIENTS is 1,024.

## 6. pqcKeyStatus / pqcVerify
Precompiles `0x...0a02` (`pqcKeyStatus(address) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)`) and `0x...0a01` (`pqcVerify(bytes pubkey, bytes sig, bytes message) view returns (bool)`; key 2592 B, sig 4627 B; 25,000 gas + 8 per byte). From viem: `publicClient.call({to, data: encodeFunctionData(...)})`, then decode manually. Guard: an inactive precompile (mainnet today) answers success with EMPTY data, so require `ret.length >= 160` for status and `ret.length == 32` for verify, else revert `PrecompileInactive` (Countersign `_requirePqSignature`, `app/src/lib/reads.ts`).
Live: `spike/rpc-check.mjs` read the Lockstep vault deployer (0xb9c49f02fbcfad4390a255f5647410e2e38d0d48): 2752 bytes returned, registered=true, algorithmId=1, 2592-byte key, possessionProven=false (an account like that would fail our possessionProven check; QoreX-registered accounts report true per Countersign S-2). Chain id 9800 confirmed; RPC has CORS `*`.

## 7. Faucet
https://dashboard.qorechain.io/faucet: dashboard sign-in, claim to the `qor1` address; one claim per 24 h per account and per address: 100 QOR + 1000 fUSD + 0.5 fETH + 0.02 fBTC (Countersign CLAUDE.md). Captcha not documented (not tested, per instructions). Owner action. Fund other demo wallets by claiming once and sending on.

## Smoke test (`spike/smoke.mjs`, `pnpm smoke`)
3 ML-KEM-1024 keypairs, random 32 B AES key, `shamir-secret-sharing@0.0.4` 2-of-3 (33 B shares), each share sealed to one keyholder with AAD `hanko|poll1|ballot1`. Result: PASS in both modes. Envelope per share (1 recipient): hybrid 1753 B, mlkem-only 1721 B; one hybrid envelope to 3 recipients: 5080 B. Two opened shares recover the key; one share does not; wrong recipient, wrong AAD and wrong purpose all throw.
