# Hanko on-chain end-to-end run (qorechain-diana)

**Run by script with the app's crypto library; the browser QoreX path is proven separately.**

- Contract: [0x0527b51e3af8eeb53d63edaba32f2064c512af78](https://explore.qore.network/address/0x0527b51e3af8eeb53d63edaba32f2064c512af78?network=testnet)
- Poll id: **1** ("Which workshop helped you most?", 3 options, 3 keyholders, allowlist of 3 voters)
- Final `getResult(1)`: finalized=true, totals=[1,1,1], spoiled=0, status=Finalized
- Expected: V0 option 0, V1 option 2, V2 re-voted option 1 (latest counts) gives [1,1,1], spoiled 0. Actual matches.
- Relayer spend: outflow 7.603997 QOR, of which 5.76 QOR sits in the actor accounts; **net burned in fees 1.843997 QOR**.
- Every action is authorised by the actor's ML-DSA-87 signature (verified on chain by pqcVerify); one relayer account (with a Hanko-scoped EVM window) submitted all contract txs in this run: the deployer `0xd0E73A81…5065`. The live app's relay later uses a separate account, `0x9cCCb0F3…1c3D`, so the deployer key is never on a server.

## Transactions and checks

| Step | What | Actor | Tx | Gas used | Expected | Actual | Decoded result |
|---|---|---|---|---|---|---|---|
| 1a | Relayer funds 6 actor accounts with 1 QOR each (bank send) | relayer | [DE0BE0D5D7…](https://explore.qore.network/tx/DE0BE0D5D79BC31FAD04A9971C66EE206852A68A5A5975BF4DE15347DA1C37B0?network=testnet) | 378444 | success | success |  |
| 1b | Register ML-DSA-87 key for K0 | K0 0xADfa90…0d30 | [25DFD320FE…](https://explore.qore.network/tx/25DFD320FE38A4A95B6B0A7A1139E07E3CF513BDAB617F8C4B02B1211F67D716?network=testnet) | 343811 | success | success |  |
| 1b | Register ML-DSA-87 key for K1 | K1 0x80a9e6…a155 | [BF97848CD3…](https://explore.qore.network/tx/BF97848CD34A232EAE9838794439037BEDE06F0CEB4366ED333A0BAA36ADE6E6?network=testnet) | 343811 | success | success |  |
| 1b | Register ML-DSA-87 key for K2 | K2 0xd630b1…A5d8 | [C06767C75C…](https://explore.qore.network/tx/C06767C75C4092315548C151B029FFC01ACA4C3098B4A3732D52F5ECB4EB1BB0?network=testnet) | 343811 | success | success |  |
| 1b | Register ML-DSA-87 key for V0 | V0 0x4FdCB0…f4F1 | [B5BE5D7F38…](https://explore.qore.network/tx/B5BE5D7F38F018BEF754A82ECE334EB06554CE8FEBEF0E23F1489D4F766C7A7A?network=testnet) | 343811 | success | success |  |
| 1b | Register ML-DSA-87 key for V1 | V1 0xe6F58f…1e6D | [04DA42552B…](https://explore.qore.network/tx/04DA42552BEEC057F6EC6352AFBA6DA657C9C7FBB7619336E7A6746ABBBE1779?network=testnet) | 343811 | success | success |  |
| 1b | Register ML-DSA-87 key for V2 | V2 0x090dC5…B647 | [590B599B21…](https://explore.qore.network/tx/590B599B212ABA8A2D248F9F2535A33CB0B0489D32156C8B53DF292E64C5AC3A?network=testnet) | 343811 | success | success |  |
| 2 | Relayer opens EVM window scoped to the Hanko contract (3000 blocks, 50 txs) | relayer | [9FB18F0F6F…](https://explore.qore.network/tx/9FB18F0F6FE468DB53C35149FC1241CDB0311E6CBE3BDFA0D0D53F4552982B42?network=testnet) | 189212 | success | success |  |
| 2 | Window status after opening | relayer | n/a |  | success | live=true remainingTxs=50 remainingBlocks=2997 allowedTargets=0x0527b51e3af8eeb53d63edaba32f2064c512af78 |  |
| 3 | K0 registers its ML-KEM-1024 key (registerKemKey, ML-DSA signed) | K0 0xADfa90…0d30 | [0x7851ba74…](https://explore.qore.network/tx/7BE1ACBE59C822517D58D70A997DB58BC70668F68467DEFC68AEB9927D753D29?network=testnet) | 1390278 | success | success | KemKeyRegistered(account=0xADfa90bD4160A10B0BA60e6F57efD9F339F80d30) |
| 3 | K1 registers its ML-KEM-1024 key (registerKemKey, ML-DSA signed) | K1 0x80a9e6…a155 | [0x88a66d0d…](https://explore.qore.network/tx/963C2C517DCCB71107D238D6DBDE7C467838C491428863BBD71A26F1F2D8737C?network=testnet) | 1390218 | success | success | KemKeyRegistered(account=0x80a9e6D72723cd3aE37deFfaaFB397837ED1a155) |
| 3 | K2 registers its ML-KEM-1024 key (registerKemKey, ML-DSA signed) | K2 0xd630b1…A5d8 | [0x890c7515…](https://explore.qore.network/tx/F1609C70A97960B311CCA70D12496580F330ABFE079E93922913E50E36969237?network=testnet) | 1390170 | success | success | KemKeyRegistered(account=0xd630b1782dA70c1437617Ea53C2316a8655BA5d8) |
| 4 | V0 creates the poll (createPoll, ML-DSA signed; closes at 2026-11-30T10:41:29.000Z) | V0 0x4FdCB0…f4F1 (relayed) | [0x1097142d…](https://explore.qore.network/tx/86267499ABE59584110A6F9EA20ADBF7D76A46354F633E4AC000FF2E1E84D756?network=testnet) | 4131063 | success | success | PollCreated(pollId=1) |
| 6a | ADVERSARIAL (a): V1 ballot, wrong ML-DSA key, mined and reverted | relayer | [0xc54aef85…](https://explore.qore.network/tx/8BB7DD26BC4F9A86018EF2497DD7A526534D33B5FA569AA5D1E5C49402CC3AA6?network=testnet) | 450000 | reverts (BadPqcSignature) | reverted |  |
| 6d | ADVERSARIAL (d): K0 postTally before close, mined and reverted | relayer | [0x2dc62de4…](https://explore.qore.network/tx/4592B2E3415EB5C0AB96A3DC59F373C460D80404AF94D1C324E8C5D47E74A0CA?network=testnet) | 150000 | reverts (PollNotClosed) | reverted |  |
| 5 | V0 votes option 0 (castBallot, ML-DSA signed) | V0 0x4FdCB0…f4F1 (relayed) | [0x4b9e4772…](https://explore.qore.network/tx/7C8BEFC36DF180D14A77E62C621E107C28E041E692911F556002C104504D2E33?network=testnet) | 540327 | success | success | BallotCast(pollId=1, ballotId=1, voter=0x4FdCB017C7ACC236dC3e0A5F2BB9d1978b3Bf4F1) |
| 5 | V1 votes option 2 | V1 0xe6F58f…1e6D (relayed) | [0x32b24a54…](https://explore.qore.network/tx/BE9BCA0B6389C6FC0FDD59F261F79F9EE929882C49C8CEF9B9B78CDBA8065CFF?network=testnet) | 506211 | success | success | BallotCast(pollId=1, ballotId=2, voter=0xe6F58fcedb3A74239fba9bfE4e47c3E67fA71e6D) |
| 5 | V2 votes option 0 (first ballot) | V2 0x090dC5…B647 (relayed) | [0x4b8074ad…](https://explore.qore.network/tx/D0F4CF34E70509D7E0CA96256C28EAE7F506DFA84EFC01A2CF26711EF4C06184?network=testnet) | 506151 | success | success | BallotCast(pollId=1, ballotId=3, voter=0x090dC57181467ad93f6014E5D4b32663c708B647) |
| 5 | V2 RE-VOTES option 1 (second ballot; latest wins) | V2 0x090dC5…B647 (relayed) | [0xff0039b5…](https://explore.qore.network/tx/3F61AD3B593496EF722F45D7DB0AC28618E50FB55C4DC12B715A9F5D9F0BFF8B?network=testnet) | 466771 | success | success | BallotCast(pollId=1, ballotId=4, voter=0x090dC57181467ad93f6014E5D4b32663c708B647) |
| 6b | ADVERSARIAL (b): V2 old ballot resubmitted, mined and reverted | relayer | [0xc6d0da15…](https://explore.qore.network/tx/CA633E1F3137F7851FB0F0E7947F4C95BA9FABE736219EDE84548658A1E8A5BF?network=testnet) | 450000 | reverts (BadPqcSignature) | reverted |  |
| 6c | ADVERSARIAL (c): non-allowlisted K0 votes, mined and reverted | relayer | [0x6e82fbb1…](https://explore.qore.network/tx/D9523015F64450411CFE47BF4CF1A33A1A26F0D11871DFF889684D99ADB5F378?network=testnet) | 450000 | reverts (NotEligible) | reverted |  |
| 5b | Confidentiality check: calldata and event data of all 4 ballot txs contain no option JSON markers | script | n/a |  | no marker ({"o":, "o":, "n":) in any ballot tx input or log | none found in 4 txs | 0x4b9e477266c14490a3d31278265cb03d3338f25c2486c84cc51f6bc5f39e2c39 (15909 B); 0x32b24a5458429446b2f758bb2f36b8383ffbda90655280c0dcf2d58628ccbf73 (15909 B); 0x4b8074adf4d04999142b8d918fbdc23070b6e84bea73b0e73c07c6c5e5e507ee (15909 B); 0xff0039b5c0a7075dc55f6c774dee724cbd534f1ffc91ea09bda989af515b14b3 (15909 B) |
| 7a | K0 posts reshares (its opened shares, sealed to the other two keyholders) | K0 0xADfa90…0d30 (relayed) | [0xaa7744c8…](https://explore.qore.network/tx/1EA6AC8DC388F63B393346B136CE9AE0F13FDC42C30A47AB3125C0BA7CD5961F?network=testnet) | 338067 | success | success | Reshared(pollId=1, keyholder=0xADfa90bD4160A10B0BA60e6F57efD9F339F80d30) |
| 7a | K1 posts reshares (its opened shares, sealed to the other two keyholders) | K1 0x80a9e6…a155 (relayed) | [0x32f50aae…](https://explore.qore.network/tx/943C6C66B007F343CEFE269816BD7666D9AFB67FCA4464CC1557AB7C043A5DF0?network=testnet) | 340352 | success | success | Reshared(pollId=1, keyholder=0x80a9e6D72723cd3aE37deFfaaFB397837ED1a155) |
| 7c | K2 counts alone from only its own share (offline assertion, no tx) | K2 | n/a |  | cannot decrypt: 0 votes recovered, all 3 latest ballots unreadable | alone: totals [0,0,0] spoiled 3; own share used twice: totals [0,0,0] |  |
| 7b | K0 posts signed tally [1,1,1], spoiled 0 (postTally) | K0 0xADfa90…0d30 (relayed) | [0xc18d8311…](https://explore.qore.network/tx/14D1544744CC12494C1D85DD0C0894D3601D1096E05D405416B6D1404954F1E5?network=testnet) | 266156 | success | success | TallyPosted(pollId=1, keyholder=0xADfa90bD4160A10B0BA60e6F57efD9F339F80d30, digest=0x63b2394d9a1053b3736353de1831c42aa10cf7901787bc6ebc5114f9c3795398) |
| 7b | K1 posts signed tally [1,1,1], spoiled 0 (postTally) | K1 0x80a9e6…a155 (relayed) | [0x43640880…](https://explore.qore.network/tx/339E4A7683ED16787203AD2DBC289B9F3FA66265C9552C359B08161B43652D81?network=testnet) | 363098 | success | success | TallyPosted(pollId=1, keyholder=0x80a9e6D72723cd3aE37deFfaaFB397837ED1a155, digest=0x63b2394d9a1053b3736353de1831c42aa10cf7901787bc6ebc5114f9c3795398); Finalized(pollId=1, totals=[1,1,1], spoiled=0) |

## Adversarial cases (each must be refused)

Explorer note: switch explorer.qore.network to **Testnet** (top right). It labels the outer Cosmos tx "success" even when the EVM call reverted; the revert shows as `status 0x0` in `eth_getTransactionReceipt` on https://evm-testnet.qore.host.

| Case | Expected revert | eth_call result | Mined failed tx |
|---|---|---|---|
| (a) V1's ballot signed by the wrong key (K0's ML-DSA key) | BadPqcSignature | reverted: **BadPqcSignature** | [0xc54aef85…](https://explore.qore.network/tx/8BB7DD26BC4F9A86018EF2497DD7A526534D33B5FA569AA5D1E5C49402CC3AA6?network=testnet) (gas 450000) |
| (b) V2's OLD first ballot (valid when signed) resubmitted after the re-vote | BadPqcSignature | reverted: **BadPqcSignature** | [0xc6d0da15…](https://explore.qore.network/tx/CA633E1F3137F7851FB0F0E7947F4C95BA9FABE736219EDE84548658A1E8A5BF?network=testnet) (gas 450000) |
| (c) non-allowlisted account K0 casts a validly signed ballot | NotEligible | reverted: **NotEligible** | [0x6e82fbb1…](https://explore.qore.network/tx/D9523015F64450411CFE47BF4CF1A33A1A26F0D11871DFF889684D99ADB5F378?network=testnet) (gas 450000) |
| (d) postTally before the poll closes | PollNotClosed | reverted: **PollNotClosed** | [0x2dc62de4…](https://explore.qore.network/tx/4592B2E3415EB5C0AB96A3DC59F373C460D80404AF94D1C324E8C5D47E74A0CA?network=testnet) (gas 150000) |

## Final state

`getResult(1)` = `(finalized=true, totals=[1,1,1], spoiled=0)`; `status(1)` = Finalized.

Sum of gas used across the rows above: 15759384.
