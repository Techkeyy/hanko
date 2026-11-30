# AI usage

For the Best AI-Native Build award: the workflow, the generated work and the human contribution. Source: the dated log in `director.md`.

## Workflow

Claude acted as **director**, following the owner's master director standard: write a product contract, a claim ledger and a payoff table first, then dispatch builders, then check their work independently. Sonnet sub-agents built the parts. Haiku did small chores. The director kept `director.md` as the log, committed at checkpoints, and scanned for secrets before each commit.

## What each agent produced

| Agent | Output |
|---|---|
| Director (Claude) | Product contract, claim ledger, payoff table, task briefs, verification, `director.md`, relay fix plan |
| Sonnet: spike | `SPIKES.md`: what QoreX, QoreSeal and the precompiles can do from a browser. Found that QoreX refuses KEM registration |
| Sonnet: contract | `contracts/src/Hanko.sol` and forge tests (51, then 70) |
| Sonnet: audit | `contracts/AUDIT.md`, two fixes, 5 added tests (75 total) |
| Sonnet: deploy tooling | `scripts/`: keygen, account setup, deploy, status |
| Sonnet: web app | `web/`: crypto library, pages, 7 vitest at first |
| Builder agent: relay | `web/relay/handler.ts`, validation tests (10 vitest total) |
| Sonnet: e2e proof | `scripts/e2e.ts` and `proofs/E2E.md` |
| Sonnet: docs | README, THREAT_MODEL, this file |
| Haiku | Chores |

## What the director checked independently

- Re-ran `forge test` after each contract change: 51/51, then 70/70, then 75/75.
- Grepped the contract for the fail-closed precompile guards, the sum check and the replay tests.
- Read the on-chain state with `cast`: `getResult(1)` and `status(1)` after the e2e run.
- Checked the deployed contract's `signArbitraryBytes` on chain.
- Ran a live relay test: a bad-signature `registerKemKey` returned 400 `BadPqcSignature` and sent nothing.
- Read the `KemKeyRegistered` log for the owner's browser registration tx.
- Checked the home page screenshot against the live contract.

## Where the AI was wrong, and how it was caught

| Mistake | How it was caught | Result |
|---|---|---|
| The first design required `possessionProven`. | The spike read a live account: registered, but false. | Dropped. A fresh ML-DSA signature bound to the actor is required instead. |
| The plan registered keyholder KEM keys in the native registry from QoreX. | The spike found QoreX refuses `MsgRegisterKEMKey` from websites. | Hanko keeps its own KEM key registry, bound by an ML-DSA signature. |
| The plan assumed a QoreX account can send EVM transactions. | Owner UAT: "QoreX is on a different account". The account was coin-118, so its `qor1` address differs from the EVM address. | Actor became the native account. A relay was added. |
| The relay crashed on Vercel. | Root cause: Vercel's loader cannot `require()` ESM-only `@noble/hashes` v2, pulled in by `@cosmjs`. | The relay is bundled to one ESM file with esbuild. |
| The relayer mnemonic was stored with quotes in the Vercel secret. | Found while debugging the live relay. | Re-added without quotes. |
| Two replay bugs in the contract. | The audit pass. AUD-01: an old signed ballot could roll back a re-vote. AUD-02: an old KEM registration could be replayed. | Fixed with nonces in the digests, with tests. |
| The web builder's plain `pnpm install` picked up a stray `~/pnpm-workspace.yaml` and rewrote files in the home folder. | The web builder reported it. | Reported to the owner. Those files are outside the repo and could not be restored from git. The repo's web install now uses `--ignore-workspace`. |

Scripted tests passed before the browser path worked. The e2e run is scripted. The owner's real-QoreX test is what found the account mismatch.

## Human contribution

The owner:

- Chose the idea and the name.
- Completed the fest registration.
- Funded the deployer from the faucet (the faucet needs a dashboard sign-in).
- Approved making the repo public.
- Approved creating and funding the relayer and putting its key in Vercel. The permission classifier had blocked both until then.
- Ran the browser UAT with a real QoreX account, found the coin-118 problem, and retried after the fix. The key-registration step passed (tx `0x4e5ff9ca382095b77a73d66ad4f54e3b9218fe95a5f57da577092bd664da7150`).
- Ran the full browser poll with two QoreX accounts, one step at a time: register keys, create, vote and re-vote, share, count, Finalized `[0,2,0]` ([proofs/BROWSER_UAT.md](proofs/BROWSER_UAT.md)).
- Records the demo video.

## Status

The browser UAT passed (poll 2, Finalized from two QoreX accounts). The demo video is being recorded. This file will not claim more than `director.md`, `proofs/E2E.md` and `proofs/BROWSER_UAT.md` show.
