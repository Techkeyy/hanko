# Browser UAT: a whole poll driven from real QoreX accounts

Date: 2026-11-30. Network: `qorechain-diana`. Contract `0x0527b51e3af8eeb53d63edaba32f2064c512af78`. Live app: https://hanko-gold.vercel.app/p/2

Explorer links use the Cosmos tx hash (the explorer does not resolve 0x hashes); the `0x` hash shown in each link is the EVM hash, which you can check on the EVM RPC (`eth_getTransactionByHash`). If a link says "not found", switch the explorer to **Testnet** (toggle at the top right).

The project owner ran every step in a normal browser with the QoreX extension. There were no scripts and no dev tools. Two QoreX accounts on one recovery phrase acted as two keyholders and two voters. Every action was signed with ML-DSA-87 through QoreX `signArbitrary`, sent by the Hanko relay, and checked on chain by `pqcVerify`.

| # | Step (in the browser) | Actor | Tx |
|---|---|---|---|
| 1 | Register ML-KEM-1024 key (Keyholder page) | Account 1, `0x3ee811d2…7ae6` | [`0x4e5ff9ca…`](https://explore.qore.network/tx/64B2CAF1B7A57B32DB62A6CFE65025711AAD8F9F29E29A60FEBE2092BC22A30F?network=testnet) |
| 2 | Register ML-KEM-1024 key | Account 2, `0xb5975a93…bcae` | on-chain check: `kemKeyOf` = 1568 bytes, `kemNonce` = 1 |
| 3 | Create poll #2 "Which demo city?" (3 options, keyholders Acct 1, Acct 2 and a script backup) | Account 1 | [`0x9c337b46…`](https://explore.qore.network/tx/E9AC2403A0DF04CBB5A8562DCF636D13B1C74BBE9BE4E612DD31E1FE54427B4F?network=testnet) |
| 4 | Vote (ballot #5) | Account 1 | [`0x9577d05b…`](https://explore.qore.network/tx/425973E99F8433B9F1B7EA3D66BCEE3DF5EEA0753443CD6FBDFE20DA3D5BAC0E?network=testnet) |
| 5 | Vote (ballot #6), then change the vote (ballot #7; only #7 counts) | Account 2 | [`0xdfa887da…`](https://explore.qore.network/tx/3FC79F6F7FEAB32E2EC093756C336DB968D5C3F1183FE003AA81B3B2ED6E940F?network=testnet), [`0x6ab0c7ae…`](https://explore.qore.network/tx/CC8944CF2FF22A9C54D0EFE03BDD1ADFE5F6A64C19A2B6DAEBF6608D4601E508?network=testnet) |
| 6 | Share my part (reshare) | Account 1 | [`0xdb1ed581…`](https://explore.qore.network/tx/9CEA58772C820569B0A153744DA6CE0604E2AF4E6760D97399CAF4DB032771F1?network=testnet) |
| 7 | Share my part (reshare) | Account 2 | [`0xcab2470a…`](https://explore.qore.network/tx/4A637A2F131C41CBEEF767E3FD9089D81E9F32D3C1E627AE012A4674E1CB1238?network=testnet) |
| 8 | Count and sign | Account 2 | [`0x9640db06…`](https://explore.qore.network/tx/010CA02178EADA6EC801696147A56C882B1B70C61AE8108A49F5F6B576938619?network=testnet) |
| 9 | Count and sign: the second matching tally gives **Finalized `[0, 2, 0]`, spoiled 0** | Account 1 | [`0x28522ede…`](https://explore.qore.network/tx/11D5729EE29DA3D98F32DB80E8CF23DE798645325E082BA511FDD9070AF0B39B?network=testnet) |

After step 9:
- `status(2)` = 3 (Finalized).
- "Was my ballot included?" showed: "Your latest ballot (#5) is the one counted… 2 counted = 2 voters."
- The re-vote worked: Account 2 cast 3 ballots across 2 voters, and 2 were counted.
