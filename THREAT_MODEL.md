# Hanko threat model

Scope: the contract `0x0527b51e3af8eeb53d63edaba32f2064c512af78` on `qorechain-diana` (testnet), the web app, and the relay. Boundary labels: **HARD** means the contract or the cryptography enforces it. **SOFT** means it depends on people behaving or on off-chain code.

## Assets

| Asset | Why it matters |
|---|---|
| Individual votes | The secret. Never published. |
| Totals | Must match the votes cast. |
| Voter eligibility | Only allowed accounts vote, one latest ballot each. |
| Keyholder ML-KEM secret keys | They open the shares. Stored only in the keyholder's browser. |
| ML-DSA-87 keys of actors | They authorize every action. |
| Relayer account | Pays gas. Holds no authority over votes. |

## Actors

| Actor | Can see | Can do |
|---|---|---|
| Voter | Own vote, public chain data | Cast and re-cast a ballot (needs own ML-DSA signature) |
| Keyholder (3 per poll) | Own shares, reshares sent to them. With 2 keyholders: every ballot, linked to the voter address | Reshare, post a tally |
| Relayer | Every signed action it forwards | Pay gas, delay, refuse. Cannot forge |
| Creator | Poll settings | Create a poll with allowlist and keyholders. No admin power after that |
| Outside observer | All chain data: ciphertexts, envelopes, who voted and when, totals | Nothing more |
| Future quantum attacker | Stored ciphertexts and signatures forever | Break classical keys. Not ML-KEM-1024 or ML-DSA-87 |
| Thief with an ECDSA key | The same as an outside observer | Nothing in Hanko (see claim 4) |

## Claims

| # | Claim | Mechanism | Boundary | Evidence |
|---|---|---|---|---|
| 1 | Nobody reads a vote before close, except 2 colluding keyholders | Ballot AES key split 2-of-3, each share sealed with ML-KEM-1024 to one keyholder. The contract stores ciphertext only | Crypto, HARD. Keyholder honesty, SOFT | vitest "ballot crypto"; E2E.md row 7c (one keyholder recovers nothing) |
| 2 | Individual votes are never published | No plaintext path in the contract. Reshares are sealed to the two other keyholders. Only totals are posted | HARD for the chain. The two counting keyholders still see ballots | E2E.md row 5b (no plaintext markers in 4 ballot txs) |
| 3 | Stays secret after Q-Day against outsiders | ML-KEM-1024 only in the ballot path (QoreSeal `mlkem` mode), and keyholders delete their KEM secret | Crypto, HARD. Deletion is SOFT (see "Forget my key") | Design and tests. Not testable against a real quantum attacker |
| 4 | A stolen ECDSA key cannot act in Hanko | Every action carries an ML-DSA-87 signature checked by `pqcVerify` against the actor's registered key. No function reads `msg.sender` | HARD | forge `test_castBallot_badSigRefused`, `..._actorSwappedRefused`; E2E.md attack (a), tx `0xc54aef85...` |
| 5 | Only eligible voters count, after a signature check | Allowlist (or open poll with a registered PQ key), then `pqcVerify` | HARD | `test_castBallot_ineligibleRefused`; E2E.md attack (c), `NotEligible` |
| 6 | Latest ballot wins; an old signed ballot cannot roll a vote back | `ballotDigest` binds `ballotNonce[pollId][voter]` | HARD | `test_revote_replacesAndKeepsUniqueVoters`, `test_audit_staleBallotCannotRollBackRevote`; E2E.md attack (b) |
| 7 | No ballot after close | Time check | HARD | `test_castBallot_afterCloseRefused`, `test_castBallot_lastSecondOk` |
| 8 | Finalize needs 2 matching signed tallies | Two equal content hashes from two distinct keyholders | HARD | `test_tally_happyPath_finalizesOnTwoMatching`; E2E.md row 7b |
| 9 | Keyholders cannot silently drop a ballot | `sum(totals) + spoiled == unique voters` | HARD | `test_tally_sumMismatchRefused`, `test_tally_sumUsesUniqueVotersNotBallotCount` |
| 10 | Which option a ballot went to is correct | Two keyholders agree | SOFT. The contract cannot check it | Disclosed limit |
| 11 | A voter can check inclusion | Ballot id in the counted set, app button | Contract plus client | Built. Browser UAT of this step is in progress |

## Payoff table (every row has a test)

| Situation | Result |
|---|---|
| 2 or more matching tallies | Finalized |
| 2 tallies differ | Disputed, wait for the third |
| Fewer than 2 match by the reveal deadline | CouldNotCount, ballots stay sealed |
| Ballot after close | Refused |
| Ineligible voter, or no registered PQ key | Refused |
| Bad ML-DSA signature | Refused |
| Double vote | Latest counts |
| Malformed ballot | Counted as spoiled |

Tests: `test_tally_*`, `test_castBallot_*`, `test_revote_*`.

## Why `possessionProven` is not required

The first design required `pqcKeyStatus.possessionProven == true`. The spike found that live accounts report false (for example the Lockstep deployer: registered, but not proven). Requiring it would lock out real users. Hanko instead requires a fresh ML-DSA-87 signature over a digest that binds the actor, the action, the poll, the chain and the contract. That proves the actor holds the private key now, which is stronger than a flag set at registration. Test: `test_castBallot_registeredButNotProven_validSigCanVote`.

## Audit findings

From [contracts/AUDIT.md](contracts/AUDIT.md). The audit used mocked precompiles, so it is component-level.

| ID | Severity | Finding | Fix |
|---|---|---|---|
| AUD-01 | Medium | A relayer holding an older signed ballot could submit it after the voter's re-vote and roll the vote back | The ballot digest now binds `ballotNonce`. Test `test_audit_staleBallotCannotRollBackRevote` |
| AUD-02 | Medium | An old signed KEM registration could be replayed to roll a keyholder back to a retired key whose secret may be deleted | The KEM digest now binds `kemNonce`. Test `test_audit_staleKemRegistrationCannotRollBackRotation` |
| AUD-03, AUD-04 | Info | Deadline boundaries do not overlap. Garbage precompile returns fail closed | No change, regression tests added |

## Key deletion ("Forget my key") is required for long-term secrecy

The ballots stay on chain forever. If a keyholder keeps its ML-KEM secret, anyone who later gets that secret can open that keyholder's shares. Two stolen secrets open every ballot. After counting, the keyholder must click "Forget my key" in the app, which deletes the local secret. Keep no backup file either. The contract cannot enforce this. Once the secret is gone, the stored ciphertexts do not open, even with a quantum computer, unless the attacker breaks ML-KEM-1024.

A side effect: a keyholder who deletes the key cannot open older polls again. Count first.

## The relay

| Question | Answer |
|---|---|
| Can it forge or change an action? | No. The signature covers actor and content. Tests: `..._actorSwappedRefused`, `..._sigOverOtherTotalsRefused` |
| Can it delay or refuse? | Yes. Anyone can submit the same signed action directly |
| Does it see ballots? | It sees ciphertext and sealed envelopes. Not plaintext |
| Is it trusted for secrecy? | No |

## Disclosed limits

- 2 colluding keyholders can read votes or agree on a false total.
- The counting keyholders see each ballot linked to the voter address.
- Turnout (who, when) is public.
- Not receipt-free. A voter can prove their vote.
- Which option a ballot went to is the keyholders' attestation.
- Ballot bytes are in event logs. The public node prunes history, so recounting needs an archive node.
- Open polls are sybil-open. Use an allowlist for a real electorate.
- A keyholder's tally or reshare is one-shot.
- QoreX signing is blind: it shows a 32-byte digest. The app shows what the digest binds.
- Testnet only. Mainnet needs the PQC precompiles activated by governance.
- Contract tests use mocked precompiles. Real `pqcVerify` was exercised by the scripted on-chain run (E2E.md). Malformed-signature behaviour of the real precompile is untested. The contract fails closed either way.
- A full browser poll with real QoreX accounts is proven ([proofs/BROWSER_UAT.md](proofs/BROWSER_UAT.md), Finalized `[0,2,0]`). Both browser keyholders were accounts held by one owner, so it shows that the mechanism works, not that the keyholders were independent.
