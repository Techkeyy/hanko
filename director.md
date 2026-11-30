# Hanko: director log

> **STATUS (2026-11-30): INTEGRATION PROVEN (scripted on-chain loop, poll 1 finalized). Web live at hanko-gold.vercel.app; QoreX browser UAT pending; repo not yet public.**
> Deadline: **2026-12-02 23:59 UTC** (the project goes read-only then). Target: submit by **Dec 2 18:00 UTC**.
> Research: `Desktop/skill/idea-research/qorechain-build-before-qday-idea-research.md` (§1 to §14; the idea was called "Booth" there).
> Director standard: `Desktop/skill/master director skill.txt`. Builders: Sonnet (code), Haiku (chores). Keep credit use low.

## Product contract (Phase 1)

- **PRODUCT:** Hanko (判子, Japanese for "seal"). Secret ballots that stay secret after Q-Day.
- **INTENDED USER:** a DAO, committee, jury or hackathon panel that needs a secret vote; its voters; 3 keyholders.
- **CORE PROBLEM:** on-chain votes are public (copying, herding, pressure). Classically encrypted votes stored on a public chain become readable on Q-Day.
- **CORE PROMISE:** individual votes are never published. Only totals are, after 2 of 3 keyholders post matching ML-DSA-87-signed counts that the contract verifies.
- **CORE OUTCOME:** *Hanko is only genuinely working when a poll created by anyone, voted on by voters in their own browsers through QoreX, is counted by 2 of its 3 keyholders in the Hanko web app, and the contract finalizes totals that match the votes cast, while no individual vote ever appears on chain or on any public page.*

**Real user journey (the primary acceptance test, all in the deployed web app):**
1. The creator connects QoreX and creates a poll: question, options, closing time, voter allowlist, 3 keyholders (who have set up keys in the app).
2. A voter opens the poll link, connects QoreX, picks an option, and seals it. QoreX asks for one signature and one tx. The page shows "Your vote is sealed". The explorer shows only ciphertext.
3. The poll closes. Each keyholder opens the poll in the app and clicks "Count". The app opens their shares, re-seals them for the other keyholders, reconstructs the ballots locally, counts them, and posts signed totals.
4. Once 2 posts match, anyone sees the totals. A voter clicks "Was my ballot included?" and sees ✓.
5. The keyholder clicks "Forget my key" (deletes the local KEM secret).

**Keyholder setup (one time):** the app generates an ML-KEM-1024 keypair in the browser, registers the public key on chain, and keeps the secret locally (with a backup file download). It is never sent anywhere.

## Scope

- **NOW:** contract (polls, allowlist, ballots + voter ML-DSA sig via pqcVerify, share commitments, peer re-seal batches, signed tallies, finalize on 2 matching, Disputed, CouldNotCount); web app (create / vote / keyholder setup / count / results / inclusion check); Foundry tests + CI; deploy on diana; tx proof table; README, AI_USAGE.md, THREAT_MODEL.md, video.
- **NEXT (only if NOW is done):** sealed-until-close mode (public recount); re-voting UI polish.
- **LATER:** receipt-freeness, ZK validity proofs, mainnet (needs the PQC precompiles activated by governance).
- **DISTRACTION:** token-weighted voting, liveness bonds, cross-VM receipt.

## Claim ledger (from research §11b; status updates as proof lands)

| Claim | Mechanism | Boundary | Status |
| --- | --- | --- | --- |
| Nobody can read a vote before close (except 2 colluding keyholders) | Ballot AES key Shamir 2-of-3, each share QoreSeal'd to one keyholder | Crypto + contract stores ciphertext only | UNPROVEN |
| Individual votes are never published (only the counting keyholders see them) | Only totals are posted; peer shares are re-sealed, never published in the clear | Contract has no plaintext path | UNPROVEN |
| Stays secret after Q-Day against outsiders | ML-KEM-1024 + X25519 hybrid; keyholders delete their KEM key | Crypto | UNPROVEN |
| A stolen classical key can't cast a vote | Ballot carries ML-DSA-87 sig (QoreX signArbitrary), verified by pqcVerify against pqcKeyStatus (possessionProven) | Contract (HARD) | UNPROVEN |
| Counted by a panel that has to agree | finalize needs 2 matching pqcVerify'd tallies over the same counted-set hash | Contract (HARD) | UNPROVEN |
| A voter can confirm their ballot was included | Ballot ID in the signed counted set | Contract + client | UNPROVEN |

Disclosed limits: 2 colluding keyholders can read votes or agree on a false total; not receipt-free (a voter can prove their vote); turnout (who voted) is public; recount from history needs an archive node.

## Payoff table (research §10, the code must implement every row)

2+ matching → Finalized · 2 differ → Disputed, wait for the 3rd · <2 match by the reveal deadline → CouldNotCount (ballots stay sealed) · ballot after close → refused · ineligible or no proven PQ key → refused · bad ML-DSA sig → refused · double vote → latest counts · malformed ballot → counted as spoiled.

## Rubric → evidence

Works 25% (live site + tx table) · Tech 25% (QoreSeal, KEM registry, pqcKeyStatus, pqcVerify, EVM window, QoreX; kits in package.json) · PQ correctness 20% (THREAT_MODEL, tests, CI, ret.length guards, possessionProven, AAD) · Originality 15% (only encrypted-ballot entry of 270) · Clarity 15% (video, README).

## Owner actions needed

- [x] Fest registration complete (owner confirmed 2026-11-30) (GitHub, details, X, QoreX testnet address).
- [ ] Testnet QOR from the faucet for the demo wallets.
- [ ] Final UAT, step by step.

## Log

- 2026-11-30: Re-ran research (§13/§14): no voting rival among 270. signArbitrary bytes = `"qorechain-msg-v1|" + chainId + "|" + data` (proven by the Countersign repo). Folder and repo created. Spike agent dispatched (QoreX browser APIs, KEM registration from the browser, QoreSeal in the browser).
- 2026-11-30: Owner confirmed fest registration. Contract builder (Sonnet) dispatched in parallel with the spike. Design simplification: no share commitments in NOW (they only matter for the NEXT public-recount mode). The counted set is decided on chain (latest ballot per voter), and the contract enforces sum(totals) + spoiled == unique voters, so keyholders cannot silently drop a ballot (HARD). Which option a ballot went to is still the keyholders' attestation.
- 2026-11-30: Contract builder done (979c199). Director re-ran `forge test`: **51/51 pass** (mock precompiles, so L2 / COMPONENT PROVEN). Fail-closed precompile guards, possessionProven, sum check and replay tests confirmed by grep. The critical-bug/audit pass is still owed before deploy. Waiting on the spike.
- 2026-11-30: Spike done (b9e0b7d, SPIKES.md). Results: QoreX connect, signArbitrary, QoreSeal in the browser (pure JS, 33 kB gzip) and precompile reads WORK. **Blocked:** QoreX refuses MsgRegisterKEMKey from websites, so Hanko keeps its own keyholder KEM registry, bound by a pqcVerify'd ML-DSA sig (covers the rubric's "registered recipient keys + ML-DSA key binding" on chain). **Risk:** QoreX browser EVM send is docs-only, not proven by any fest repo (qredit says it failed), so every action is now **signature-authorized with an explicit actor**: anyone or a relay can submit, and an ECDSA key alone can do nothing. possessionProven is no longer required (live accounts show false); the fresh sender-bound ML-DSA sig proves possession. Seal mode: `mlkem` (pure ML-KEM-1024, no X25519 key needed). Faucet: dashboard.qorechain.io/faucet (owner sign-in, 100 QOR/24 h).
- 2026-11-30: Contract v2 (d83c9c8): the KEM registry, every action signature-authorized with an explicit actor, no possessionProven requirement, stricter guards. Director re-ran: **70/70**. Dispatched in parallel: (a) audit (critical-bug + audit skills, contracts/AUDIT.md); (b) deploy tooling in scripts/ (keygen → owner funds → setup-account → deploy → deployments/diana.json); (c) web app in web/ (crypto lib with vitest round trip, keys/new/poll pages, seal design). Reshare = one multi-recipient QoreSeal envelope per keyholder (the 64 KB cap allows ~1,800 ballots).
- 2026-11-30: Audit done (ec2b41a, contracts/AUDIT.md), **75/75**. Fixed 2 Mediums: AUD-01 stale signed ballot replayed after a re-vote (now bound to ballotNonce) and AUD-02 old KEM registration replay (now bound to kemNonce). createPoll costs ~3M gas (3 KEM key snapshots). Web builder told to take digests from the views.
- 2026-11-30: Deploy tooling done (2a8ec02; patterns from lockstep probes, @qorechain/sdk 0.14.0). Deployer **qor16rnn4qwgkmpl975humwlx54sjdrl25r9ch5827** / 0xd0E73A81C8b6C3f2FA97e6DDF352B09347f55065. Mnemonic in scripts/.env (git-ignored, verified). Run scripts with `node_modules/.bin/tsx` (pnpm hangs because of a stray ~/pnpm-workspace.yaml). Waiting on the owner to fund it from the faucet.
- 2026-11-30: **Deployed on diana.** PQ key registered (tx 58B009BF…, possessionProven=true). Window tx 2D80E328…. Deploy tx 0x77804af1…. Contract **0x0527b51e3af8eeb53d63edaba32f2064c512af78** (deployments/diana.json; built from audited ec2b41a, 75/75). On-chain signArbitraryBytes check OK. Status: DEPLOYED / CORE LOOP UNPROVEN on chain. Next: scripted e2e loop on chain (proves the real pqcVerify path), then the browser UAT with QoreX.
- 2026-11-30: Web app done (4553e9c): 7/7 crypto vitest; pages /, /keys, /new, /p/:id. **Live: https://hanko-gold.vercel.app** (Vercel project techkeyys-projects/hanko; .env.production holds the public contract address and deploy block). The home page renders and reads logs from the live contract (screenshot checked). CI pnpm aligned to 11. Side effect to report to the owner: the web builder's first plain `pnpm install` used the stray ~/pnpm-workspace.yaml and rewrote ~/pnpm-lock.yaml and ~/node_modules (untracked, can't be restored from git). The on-chain e2e agent is running (scripts/e2e.ts, proofs/).
- 2026-11-30: **On-chain e2e PASS** (de0cc2b, proofs/E2E.md). Poll 1 Finalized [1,1,1], spoiled 0, with a re-vote; 4 attacks refused with mined failed txs (BadPqcSignature ×2, NotEligible, PollNotClosed); no plaintext in the calldata; K2 alone decrypts nothing. Director verified getResult(1) and status(1)=Finalized with cast. Real pqcVerify path proven (L3, scripted, uses the app's crypto lib). ~1.84 QOR burned. The browser QoreX path is NOT yet proven. Going public (gh repo create) needs owner approval: the tool classifier blocked it.
- 2026-11-30: **Repo public** (owner approved): https://github.com/Techkeyy/hanko, MIT detected, **CI green** (forge + web jobs; pnpm 11 needed PNPM_CONFIG_STRICT_DEP_BUILDS=false). Starting owner UAT step 1: connect QoreX + become a keyholder (tests connect, signArbitrary and the QoreX EVM send at once).
- 2026-11-30: **UAT step 1 FAIL (owner):** "QoreX is on a different account". Root cause: the owner's QoreX account is coin-118 (native qor1 ≠ the wagmi EVM address; coin-118 can't send EVM, error 4100). Fix ordered: actor = toEvmAddress(native qor1); a Vercel relay (/api/relay, Hanko-only allowlist, simulate-first, dedicated relayer with a scoped window); a direct send stays as the coin-60 fallback. Voting becomes gasless. New trust dependency: the relay can delay or censor but never forge (disclose; anyone can resubmit a signed action).
- 2026-11-30: Relay code committed (29fca2a): actor = native account, /api/relay with allowlist + simulate-first, 10/10 vitest. NOT live: the relayer setup (new account, 30 test QOR from the deployer, PQ registration, mnemonic into a Vercel prod env var) was blocked by the permission classifier. Waiting on the owner's approval.
- 2026-11-30: **Relay live.** Relayer qor1nnxtpueg72muqvdgk5c03dyavt5yu8pas65mt5 / 0x9cCCb0F328F2b7C031A8B530f8b49d62e84e1c3D (owner approved; funded 30 QOR tx B2B182DE…, PQ key tx F08ADA7C…). Two bugs root-caused: (1) Vercel's loader can't require() ESM-only @noble/hashes v2 pulled by @cosmjs 0.39 (via @qorechain/sdk), so the relay source is now web/relay/handler.ts, bundled with esbuild to web/api/relay.mjs (`pnpm build:relay`, gitignored, uploaded via .vercelignore); (2) the mnemonic was stored with quotes, so the Vercel secret was re-added unquoted. Live test: a bad-sig registerKemKey → 400 BadPqcSignature, nothing sent. 10/10 vitest. Next: owner retries UAT step 1.
- 2026-11-30: **UAT step 1 PASS (owner, real QoreX, coin-118 account):** browser keygen → QoreX signArbitrary → relay → registerKemKey, tx 0x4e5ff9ca…7150, for the owner's actor 0x3ee811d2f138ec831074a725c2bd97e6ff3b7ae6 (director verified the KemKeyRegistered log). The browser signing path is proven at L4 for the key step. Docs agent dispatched (README, THREAT_MODEL, AI_USAGE via the perfect-readme skill).

- 2026-11-30 UAT step 2 PASS: owner Account 2 (qor1kkt44…qskl, actor 0xb5975a93984193564f8581474fbc6a721b81bcae) funded 5 QOR (tx 67E24DD2…80ED), registered PQ key via a QoreX transfer, then registered its KEM key in the app via relay. Verified on chain: kemKeyOf = 1568 bytes, kemNonce 1. Next: browser poll with keyholders Acct1 0x3ee8…7ae6, Acct2 0xb597…bcae, script K 0xADfa…0d30.
- 2026-11-30 UAT step 3 PASS: owner created poll 2 in browser (https://hanko-gold.vercel.app/p/2); ballots on chain: #5 Acct1 (tx 0x9577d05b…), #6 and #7 Acct2 (re-vote; latest #7, tx 0x6ab0c7ae…). Next: after close, both accounts Share my part, then Count and sign.
- 2026-11-30 UAT step 4 PASS: poll 2 Finalized [0,2,0] spoiled 0 entirely from browsers (reshares 0xdb1e…/0xcab2…, tallies 0x9640…/0x2852…). proofs/BROWSER_UAT.md written; README proof table updated.
- 2026-11-30 Cold reviewer pass (fresh Sonnet agent, fresh clone): 75 forge, 10 vitest, build OK; 4 chain txs spot-checked OK; no secrets. Fixed (4aab3a8): stale "unproven" text in THREAT_MODEL and AI_USAGE, the one-owner caveat in the proof row, a "Proof in 30 seconds" block, Shutter/MACI links, a relayer-accounts note in E2E.md, Node/pnpm notes, the voters label, a no-wallet hint. Root cause of the slow load: sequential 5k-block getLogs from deploy (~1 block/s growth), now 9k chunks with 8 in parallel. Deployed: /p/2 renders Finalized in ~4.7s from navigation (was 20s+).
- 2026-11-30 Site redesign "The Sealing Room" (design/BRIEF.md): Sonnet builder; ink/paper/vermilion system, stamped envelope hero (owner image), Q-Day time scrubber, sticky ballot story, live polls, proof register, limits, colophon; app pages as paper ballot sheet / keyholder rite / drafted document. Director review: desktop + 375px checked, no overflow, scrubber and story verified in DOM; fixed inaccurate relay copy and a self-referential poll #2 hint. tsc, 10 vitest, UI text audit clean.
- 2026-11-30 Repo audit (fresh Sonnet agent): no secrets tracked; 75 forge, tsc clean, 10 vitest, build OK, UI text audit clean. README rewritten with perfect-readme skill + 7 live screenshots (docs/screenshots). Kept spike/ (SPIKES.md evidence) and director.md (AI_USAGE source); moved design brief to docs/; .gitignore adds *.tsbuildinfo and .env.*. Film: treatment + builder prompt in Desktop/demo videos/hanko-film; VPS freed to 2.5 GB (owner approved removing motion/public/onescan); builder phase 1 running.

## 2026-11-30 late: film v3 + explorer links
- Film v3 delivered (Desktop/demo videos/Hanko_Demo_Final_v3.mp4): owner footage continuous, UI backdrops, envelope keyed, wallet white flash crossfaded locally. Audio not auditioned by ear.
- Explorer links now use Cosmos tx hashes (tx_search on rpc-testnet.qore.host) + ?network=testnet; explorer defaults to Mainnet and shows reverted EVM calls as "success" (noted in site, README, proofs). Pushed 794ac6c and deployed.
- Open: scripts/e2e.ts still emits 0x explorer links.
