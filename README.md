# Hanko

**Secret ballots that stay secret after Q-Day.** Built on the QoreChain testnet (`qorechain-diana`) for Build Before Q-Day (Encrypted Apps).

- Live app: https://hanko-gold.vercel.app
- Contract: [`0x0527b51e3af8eeb53d63edaba32f2064c512af78`](https://explore.qore.network/address/0x0527b51e3af8eeb53d63edaba32f2064c512af78?network=testnet)
- On-chain end-to-end proof (poll 1 finalized at totals [1,1,1], 4 attacks refused): [proofs/E2E.md](proofs/E2E.md)

Each vote is encrypted in the voter's browser. Its key is split 2-of-3, and each part is sealed with ML-KEM-1024 (QoreSeal) to one keyholder. After close, 2 of the 3 keyholders count privately and post matching totals. The contract accepts them only with each keyholder's ML-DSA-87 signature, checked on chain by `pqcVerify`. Individual votes are never published. The counting keyholders do see them, so choose keyholders accordingly.

The full README is in progress; this page states only what is proven today.

MIT licensed.
