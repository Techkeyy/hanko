# Hanko

**Secret ballots that stay secret after Q-Day.**

[![ci](https://github.com/Techkeyy/hanko/actions/workflows/ci.yml/badge.svg)](https://github.com/Techkeyy/hanko/actions/workflows/ci.yml)

**[Live app](https://hanko-gold.vercel.app)** · **[Contract on the explorer](https://explore.qore.network/address/0x0527b51e3af8eeb53d63edaba32f2064c512af78?network=testnet)** (`0x0527b51e3af8eeb53d63edaba32f2064c512af78`) · **[On-chain proof: proofs/E2E.md](proofs/E2E.md)** · [Threat model](THREAT_MODEL.md) · [Audit](contracts/AUDIT.md) · [AI usage](AI_USAGE.md)

Hanko (判子, a Japanese seal) runs secret votes for a DAO, a committee, a jury or a hackathon panel. A voter seals a ballot in the browser. Three keyholders count it after the poll closes. The chain checks the totals. Individual votes are never published.

> *"If this vote is stored in public, can someone read it in ten years?"*

**Proof in 30 seconds:** poll [#2](https://hanko-gold.vercel.app/p/2) was run entirely from browsers with QoreX and [finalized on chain](https://explore.qore.network/tx/0x28522edeec4168e7b7ff7754db377becf6b2c51c66ea3889d8048c7a8790032e) as `[0,2,0]`, with no vote ever published. Every step was signed with ML-DSA-87 and checked by `pqcVerify`. 4 attacks were refused on chain ([E2E.md](proofs/E2E.md)). 75 contract tests and 10 web tests pass.

Built for the QoreChain Build Before Q-Day fest (Encrypted Apps track), on the testnet `qorechain-diana`. Testnet only.

## Where Hanko beats the incumbent

Shielded voting on Snapshot ([Shutter](https://docs.shutter.network/), threshold BLS-based encryption) and [MACI](https://maci.pse.dev/) (ECDH over BabyJubJub) use classical elliptic-curve crypto. Their stored ciphertexts become readable on Q-Day, and anyone who copied them today can wait.

Hanko is built the other way:

- Each ballot key is split 2-of-3, and each share is sealed with **ML-KEM-1024** (QoreSeal) to one keyholder. There is no classical key exchange in the ballot path.
- Every action (create a poll, vote, reshare, post a tally, register a key) needs an **ML-DSA-87 signature, verified on chain** by the `pqcVerify` precompile. A stolen ECDSA key can do nothing in Hanko. The contract never looks at `msg.sender`.

I did not re-run Shutter or MACI to test this. The comparison rests on their public designs. The Hanko side is what the tests and transactions below show.

## How it works

```
  voter browser                    chain (Hanko contract)               3 keyholders
  -------------                    ----------------------               ------------
1 vote -> AES-GCM ciphertext
  AES key -> Shamir 2-of-3
  each share -> ML-KEM-1024 seal
  ML-DSA-87 sign (QoreX)  ------>  2  pqcVerify the signature,
                                      check allowlist, store ciphertext
                                      + 3 sealed shares (events only)
                                                   |
                                      poll closes  |
                                                   v
                                   3  each keyholder opens own shares  <-----+
                                      and re-seals them for the other two    |
                                      (postReshares, ML-DSA signed)  ------->+
                                                   |
                                   4  two keyholders rebuild the ballots,
                                      count locally, post signed totals
                                      (postTally, ML-DSA signed)
                                                   |
                                   5  2 matching tallies, and
                                      sum(totals) + spoiled == unique voters
                                      -> Finalized. Anyone reads the totals.
```

1. **Seal.** The voter's browser encrypts the vote with a random AES key, splits the key 2-of-3, and seals one share to each keyholder's ML-KEM-1024 key. QoreX signs the ballot with ML-DSA-87.
2. **Cast.** The contract checks the signature with `pqcVerify`, checks the voter is allowed, and stores the ciphertext and three envelopes in an event. Only the latest ballot per voter counts, so re-voting works.
3. **Reshare.** After close, each keyholder opens its own share of every latest ballot and re-seals it for the other two keyholders.
4. **Count.** Any two keyholders can rebuild each ballot key, decrypt, count locally, and post signed totals. A ballot that cannot be read is counted as spoiled.
5. **Finalize.** Two matching tallies finalize the poll. Two different tallies make it Disputed until the third keyholder posts. Fewer than two matching by the reveal deadline gives CouldNotCount, and the ballots stay sealed. A voter can click "Was my ballot included?" in the app.

A keyholder should then click "Forget my key" (deletes the local ML-KEM secret). Long-term secrecy depends on that step. See [THREAT_MODEL.md](THREAT_MODEL.md).

## QoreChain features used, and where

| Feature | Where it sits in the loop |
|---|---|
| **QoreSeal, ML-KEM-1024, `mlkem` mode** | Step 1 and 3: seals each key share and each reshare. Pure ML-KEM mode, so no X25519 key is needed. |
| **Hanko's own KEM key registry**, bound by ML-DSA | Keyholders publish their ML-KEM public key with `registerKemKey`, signed with ML-DSA-87. The contract snapshots the three keys when a poll is created. We do not use the native registry because QoreX refuses `MsgRegisterKEMKey` from websites (SPIKES.md, section 4). |
| **`pqcVerify`** (precompile `0x...0a01`) | Every action is checked with it on chain. |
| **`pqcKeyStatus`** (precompile `0x...0a02`) | The contract reads the actor's registered ML-DSA key. It does not require `possessionProven`, because live accounts report false. A fresh sender-bound signature is the stronger proof. |
| **EVM windows** | The relayer opens one scoped to the Hanko contract (3000 blocks), so it can send contract txs. |
| **QoreX `signArbitrary`** | Gives the ML-DSA-87 half of each signature. Signed bytes: `"qorechain-msg-v1|qorechain-diana|0x" + 64 hex`. |
| **`@qorechain/sdk`, `@qorechain/qoreseal`, `@qorechain/qorex-rainbowkit`** | Relayer and scripts, ballot sealing in the browser, wallet connect. |

## What is proven

Levels: tests with mocked precompiles are component-level. On-chain scripted runs use the real `pqcVerify`. The browser path is proven only for the step listed.

| Claim | Evidence |
|---|---|
| A full poll runs on chain: keys, poll, 4 ballots with a re-vote, reshares, 2 signed tallies, Finalized `[1,1,1]`, spoiled 0 | [proofs/E2E.md](proofs/E2E.md), poll 1, [finalizing tx](https://explore.qore.network/tx/0x4364088047e4b4a85ac7782b63b42f20abf8a41929cb75fc56616f6e478a95bf) (row 7b) |
| 4 attacks are refused, as mined failed txs: wrong ML-DSA key (`BadPqcSignature`), stale ballot after a re-vote (`BadPqcSignature`), voter not on the allowlist (`NotEligible`), tally before close (`PollNotClosed`) | [E2E.md, adversarial table](proofs/E2E.md) |
| Ballot calldata and logs hold no plaintext vote | E2E.md row 5b, 4 ballot txs checked |
| One keyholder alone cannot decrypt | E2E.md row 7c (offline assertion, no tx) |
| A real QoreX browser key registration works end to end | Owner's browser: key generated in the page, QoreX `signArbitrary`, relay, `registerKemKey`, tx [`0x4e5ff9ca382095b77a73d66ad4f54e3b9218fe95a5f57da577092bd664da7150`](https://explore.qore.network/tx/0x4e5ff9ca382095b77a73d66ad4f54e3b9218fe95a5f57da577092bd664da7150) |
| **A whole poll driven from browsers with real QoreX accounts** (two accounts held by one owner; the third keyholder was an idle script backup): 2 keys, create, 3 ballots with a re-vote, 2 reshares, 2 signed counts, Finalized `[0,2,0]` | [proofs/BROWSER_UAT.md](proofs/BROWSER_UAT.md), [finalizing tx](https://explore.qore.network/tx/0x28522edeec4168e7b7ff7754db377becf6b2c51c66ea3889d8048c7a8790032e) |
| The contract rules (payoff table, replay, domain separation, deadlines) | 75 forge tests, plus [contracts/AUDIT.md](contracts/AUDIT.md) |

The browser run used two QoreX accounts from one owner, each acting as a keyholder and a voter. The third keyholder was a script account kept as a backup, and it did not act. Keyholders being distinct people is a deployment choice, not something the test shows.

## Browser walkthrough

1. **Keyholder page.** Generate an ML-KEM-1024 key in the browser, download the backup, then click "Register my key" (QoreX signs once).
2. **Create a poll.** Enter the question, the options, the deadlines, three keyholder addresses and who can vote.
3. **Vote.** Pick an option. The ballot is sealed in the browser and QoreX signs it. You can change your vote until the poll closes.
4. **After close, each keyholder:** clicks "Share my part", then "Count and sign" (the page shows the count before you sign).
5. **Finalized.** Anyone sees the totals. A voter can click "Was my ballot included?". Keyholders then click "Forget my key".

The full run, with every tx, is in [proofs/BROWSER_UAT.md](proofs/BROWSER_UAT.md).

## The relay

**Why it exists.** A coin-118 QoreX account has a native `qor1...` address that does not match its EVM address, and it cannot send EVM transactions (error 4100). Owner testing hit this. So the app signs each action with ML-DSA through QoreX and posts it to `/api/relay`. The relayer account sends the transaction and pays the gas. Voting is gasless.

**What it can do.** Pay gas. Delay a transaction. Refuse a transaction. See which ballots it forwards.

**What it cannot do.** Forge or change an action. The actor and every field are inside the signed digest, and the contract checks the signature on chain. The relay only accepts five Hanko functions, checks argument shapes, and simulates before sending. A bad signature returns 400 with the contract's error and sends nothing.

**Verify without us.** Anyone can submit the same signed action to the contract directly. The contract checks it the same way. The relay is a liveness and censorship dependency, not a trust dependency for correctness.

## Tests

- `forge test` in `contracts/`: **75 pass** (mocked precompiles).
- `pnpm test` in `web/`: **10 vitest pass** (ballot crypto round trip with a re-vote and a malformed ballot; relay request validation).
- CI runs both, plus the web build, on every push.

## Run it locally

```bash
# contracts
cd contracts
forge test

# web app
cd web
pnpm install --ignore-workspace
pnpm test
pnpm dev

# relay bundle (what Vercel serves)
pnpm build:relay
```

The relay needs `HANKO_RELAYER_MNEMONIC` in the environment to send. Never commit it. Use Node 22 or newer (CI uses 22; Vercel runs 24). pnpm may print an "Ignored build scripts" warning on install; it is harmless here. Use `--ignore-workspace` if a parent folder has a `pnpm-workspace.yaml`.

## Honest limits

- **Two colluding keyholders** can read every vote, or agree on a false breakdown of totals.
- **The counting keyholders see each ballot linked to the voter's address.** The vote is hidden from everyone else, not from them.
- **Turnout is public.** Who voted and when is on chain. Ballot content is not.
- **Not receipt-free.** A voter can prove how they voted by revealing their ballot secrets.
- **Which option a ballot went to is the keyholders' attestation.** The contract enforces only that every voter's latest ballot is counted exactly once: `sum(totals) + spoiled == unique voters`.
- **History is pruned by the public node.** Ballot bytes live in event logs, so a later recount needs an archive node.
- **Testnet only.** Mainnet needs the PQC precompiles activated by governance. Nothing here ran against mainnet.
- **The relay is a liveness and censorship dependency.**
- **Forgetting the key is on the keyholder.** If a keyholder keeps the ML-KEM secret, later theft of it exposes the stored ballots for that keyholder's share.
- The contract tests use mocked precompiles. The real `pqcVerify` path is proven by the on-chain scripted run, not by forge.

## Credits

- [QoreChain](https://docs.qorechain.io) kits: `@qorechain/sdk`, `@qorechain/qoreseal`, `@qorechain/qorex-rainbowkit`, `@qorechain/evm`.
- `shamir-secret-sharing`, viem, wagmi, RainbowKit, Foundry.
- [Countersign](https://github.com/ayush-ranjan-official/Countersign): the `signArbitrary` message format and the `pqcVerify` guard pattern.
- [Lockstep](https://github.com/goat-dev8/lockstep): SDK probes and the `registerKemKey` evidence we built the fallback from.

## License

[MIT](LICENSE)
