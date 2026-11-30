# Hanko contract audit

Scope: `src/Hanko.sol` (commit d83c9c8 plus this pass). Tests: `forge test`, 75 passing (70 before this pass, 5 added).
Precompiles are mocked in tests, so results are component-level (L2): nothing here was run against the live QoreChain precompiles.

## Method

critical-bug-hunter skill (read-only red-team first, then fixes for confirmed bugs only):
- Phase 0: promise and invariants taken from director.md (no vote published; totals only after 2 matching signed tallies; sum(totals)+spoiled == uniqueVoters; every action needs the actor's ML-DSA signature).
- Phase 2/3: authority matrix (eligibility = `allowed`/`openPoll`; vote counted = `latestBallot`; poll state = `status()` derived from `closesAt`, `revealWindow`, `finalized`, `tallyCount`) and the full state machine Open, Counting, Disputed, Finalized, CouldNotCount, with exact-equality timestamps at `closesAt` and `closesAt + revealWindow`.
- Phase 4/5/6: failure and replay injection, front-running by a relayer holding signed payloads, stale-signature rollback, one party blocking another.
- Phase 7: boundary timestamps (t-1, t, t+1).
- Phase 13/15: signature domain separation, replay across functions, polls, chains and contracts, actor substitution, precompile return decoding.
- Phase 16: tests of the tests (see "Test gaps closed").

project-audit skill:
- Phase 0/3: every checkable claim in the director.md ledger and payoff table was mapped to code or a test (payoff table rows all have a test).
- Phase 1: no TODO/FIXME, no `unsafe`/delegatecall/selfdestruct, no secrets in the contract; no external calls other than two fixed-address staticcalls.
- Phase 4: adversarial inputs (empty, max-size, malformed return data, duplicates).
- Phase 5: this report (wrong and matters / wrong and does not matter / verified / not verified).

## Findings

| ID | Severity | Description | Status | Test |
|---|---|---|---|---|
| AUD-01 | Medium | A signed ballot had no ordering. A relayer holding an older signed ballot could submit it after the voter's newer re-vote (the old digest was still unused), rolling the vote back. Fix: `ballotDigest` now binds `ballotNonce[pollId][voter]`, incremented on each cast. | fixed | `test_audit_staleBallotCannotRollBackRevote` |
| AUD-02 | Medium | A signed KEM registration had no nonce. Anyone could replay an old signature to roll a keyholder back to a retired KEM key (whose secret the keyholder may have deleted with "Forget my key"), so new polls would seal ballots to an unrecoverable key. Fix: `kemKeyDigest` now binds `kemNonce[account]`, incremented on each registration. | fixed | `test_audit_staleKemRegistrationCannotRollBackRotation` |
| AUD-03 | Info | Boundary check: at `t == closesAt` ballots are refused and tallies accepted; at `t == closesAt + revealWindow` posts are refused and status is CouldNotCount; a finalized poll never downgrades. No overlap or gap. | no bug (regression tests added) | `test_audit_deadlineBoundariesDoNotOverlap`, `test_audit_finalizedStaysFinalizedAfterWindow` |
| AUD-04 | Info | Malformed pqcKeyStatus return data that is long enough to pass the length guard but not valid ABI makes `abi.decode` revert. It fails closed (the call reverts, nothing is accepted). The error is a bare revert rather than `PrecompileUnavailable`. | no bug | `test_audit_garbageKeyStatusReturnFailsClosed` |

ABI impact of the fixes: no public function signature changed. `ballotDigest` and `kemKeyDigest` keep their signatures but return different values, so clients must always take the digest from the contract view (or add the nonce when computing it off chain). New public getters: `ballotNonce(pollId, voter)` and `kemNonce(account)`. `usedBallotDigest` and `DuplicateBallot` are kept; with the nonce, re-submitting the same signed ballot now fails with `BadPqcSignature` instead of `DuplicateBallot`.

## Verified, not bugs

- Domain separation: every digest starts with a distinct tag (`hanko-poll-v1`, `-ballot-v1`, `-reshare-v1`, `-tally-v1`, `-kem-v1`) and binds `block.chainid` and `address(this)`; the signed message adds `qorechain-msg-v1|<nativeChainId>|`. A signature for one action, poll, chain or contract is rejected as another (existing tests plus cross-function tests for ballot/tally).
- signArbitrary bytes are exactly `"qorechain-msg-v1|qorechain-diana|0x" + 64 lowercase hex` (tested).
- Actor substitution: the actor is always in the digest and the key is read for that actor; swapped-actor tests exist for every function.
- Eligibility: allowlist checked before the signature; open poll needs a registered PQ key. A key not on chain reverts `NoPqKey`.
- Accounting: `uniqueVoters` increments only on a voter's first ballot; the sum check uses it; `latestBallot` always points at the newest accepted ballot; totals cannot silently drop a voter.
- finalize/dispute: two equal content hashes finalize; keyholders are distinct, so one party cannot match itself; a third post after a dispute can resolve it; three-way split ends in CouldNotCount.
- Relayer front-running: submitting a keyholder's or voter's signed payload has exactly the signer's intended effect. The signer's own later submission reverts (duplicate or nonce mismatch), which is cosmetic, not a loss. No signed payload can be redirected to a different actor, poll or content.
- Unbounded loops: only fixed loops of 3 and one loop over `totals` (at most 10 options) and `options`. The creator's `voters[]` loop is paid by the creator on their own poll. Payloads are size-capped (ciphertext 2 KiB, envelope 4 KiB, reshare 64 KiB).
- Precompile calls: fixed addresses, staticcall only, so no reentrancy or state change; empty, short, wide, reverting and garbage returns all fail closed.

## Accepted limits

- Two colluding keyholders can read every vote or agree on a false breakdown of totals. The contract only enforces sum(totals)+spoiled == uniqueVoters.
- Turnout (who voted, when) is public; a relayer also sees what it forwards.
- Not receipt-free: a voter can prove how they voted by revealing their ballot secrets.
- Ballot bytes live in event logs only; a later recount needs an archive node.
- Open polls are sybil-open: any account with a registered PQ key can vote (use an allowlist for real electorates).
- A keyholder's tally or reshare is one-shot; a mistaken post cannot be corrected (the other two can still finalize).
- A keyholder who rotates their KEM key and deletes the old secret can no longer open ballots sealed to the old key (self-inflicted; the per-poll snapshot only protects voters, not the keyholder from their own deletion).
- Signing is blind: QoreX shows a 32-byte hex digest. The UI must display what the digest binds.
- Storing three 1568-byte KEM keys per poll costs about 3M gas at creation; `registerKemKey` about 1.1M. Fine on a chain with a large block limit; check before deployment.
- Not checked against live precompiles (mocks only), and the real pqcVerify behaviour on malformed signatures (revert vs false) is untested; both fail closed here.

## Test gaps closed

Tests did not exercise stale-signature rollback, exact-equality deadline ordering for a late finalize, or garbage-but-long precompile returns. These are now covered. Not covered: real ML-DSA verification (needs the live chain).
