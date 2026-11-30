# Browser UAT: a whole poll driven from real QoreX accounts

Date: 2026-11-30. Network: `qorechain-diana`. Contract `0x0527b51e3af8eeb53d63edaba32f2064c512af78`. Live app: https://hanko-gold.vercel.app/p/2

The project owner ran every step in a normal browser with the QoreX extension. There were no scripts and no dev tools. Two QoreX accounts on one recovery phrase acted as two keyholders and two voters. Every action was signed with ML-DSA-87 through QoreX `signArbitrary`, sent by the Hanko relay, and checked on chain by `pqcVerify`.

| # | Step (in the browser) | Actor | Tx |
|---|---|---|---|
| 1 | Register ML-KEM-1024 key (Keyholder page) | Account 1, `0x3ee811d2…7ae6` | [`0x4e5ff9ca…`](https://explore.qore.network/tx/0x4e5ff9ca382095b77a73d66ad4f54e3b9218fe95a5f57da577092bd664da7150) |
| 2 | Register ML-KEM-1024 key | Account 2, `0xb5975a93…bcae` | on-chain check: `kemKeyOf` = 1568 bytes, `kemNonce` = 1 |
| 3 | Create poll #2 "Which demo city?" (3 options, keyholders Acct 1, Acct 2 and a script backup) | Account 1 | [`0x9c337b46…`](https://explore.qore.network/tx/0x9c337b468b6ff1dc4d67df39e6e36e654b37d8844ace325aad596dc05f766aae) |
| 4 | Vote (ballot #5) | Account 1 | [`0x9577d05b…`](https://explore.qore.network/tx/0x9577d05b40bb8d1ddad70591e16cbb033e74a98ed2bec13218dacd7c83a27762) |
| 5 | Vote (ballot #6), then change the vote (ballot #7; only #7 counts) | Account 2 | [`0xdfa887da…`](https://explore.qore.network/tx/0xdfa887dac70566f1cc4f2816f354432313e9b53c0893080273a9f2f47229b6f6), [`0x6ab0c7ae…`](https://explore.qore.network/tx/0x6ab0c7ae4324ee484c704d6ab343efbbb428a1a8ac2c6d6beade90685c91e24e) |
| 6 | Share my part (reshare) | Account 1 | [`0xdb1ed581…`](https://explore.qore.network/tx/0xdb1ed58108e5f54ff353a1395548fbd51d7ffd2cc467361012debdb5f2f49c84) |
| 7 | Share my part (reshare) | Account 2 | [`0xcab2470a…`](https://explore.qore.network/tx/0xcab2470a7e90966a9ac5ee0788fdc6a00fe15ca988ddba89d1cf59e1b22f9a39) |
| 8 | Count and sign | Account 2 | [`0x9640db06…`](https://explore.qore.network/tx/0x9640db06a3037201b0493ef5be5b8b5ff0e5bafbf58444c0a8251764532bf291) |
| 9 | Count and sign: the second matching tally gives **Finalized `[0, 2, 0]`, spoiled 0** | Account 1 | [`0x28522ede…`](https://explore.qore.network/tx/0x28522edeec4168e7b7ff7754db377becf6b2c51c66ea3889d8048c7a8790032e) |

After step 9:
- `status(2)` = 3 (Finalized).
- "Was my ballot included?" showed: "Your latest ballot (#5) is the one counted… 2 counted = 2 voters."
- The re-vote worked: Account 2 cast 3 ballots across 2 voters, and 2 were counted.
