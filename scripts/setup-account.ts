import { buildRegisterPqcKeyMsg, clearPqcStatusCache, fetchPqcStatus, signProofOfPossession } from "@qorechain/sdk";
import { CHAIN_ID, REST, big, broadcast, loadAccount, pqcKeypairOf, txLink, uqorBalance } from "./lib.ts";

const account = await loadAccount();
console.log(`deployer: ${account.cosmos} / ${account.evm}`);

if ((await uqorBalance(account.cosmos)) === 0n) {
  console.error("Balance is 0 QOR. Fund the qor1 address from https://dashboard.qorechain.io/faucet first, then re-run.");
  process.exit(1);
}
const before = await fetchPqcStatus({ rest: REST, address: account.cosmos });
if (before.registered) {
  console.log(`ML-DSA-87 key already registered (possessionProven=${before.possessionProven}). Nothing to do.`);
  process.exit(0);
}
const pqcKeypair = pqcKeypairOf(account);
const proofOfPossession = signProofOfPossession({ chainId: CHAIN_ID, account: account.cosmos, keypair: pqcKeypair });
const msg = buildRegisterPqcKeyMsg(account.cosmos, { pqcKeypair, proofOfPossession });
const res = await broadcast(account, [msg]);
if (res.code) throw new Error(`register failed: ${JSON.stringify(res, big).slice(0, 500)}`);
const hash = res.transactionHash ?? res.txhash;
console.log(`register tx: ${hash}\n${txLink(hash)}`);

clearPqcStatusCache();
for (let i = 0; i < 10; i++) {
  await new Promise((r) => setTimeout(r, 3000));
  const s = await fetchPqcStatus({ rest: REST, address: account.cosmos });
  if (s.registered) {
    console.log(`registered: algorithmId=${s.algorithmId} possessionProven=${s.possessionProven}`);
    process.exit(0);
  }
}
console.error("Registration tx sent but status not yet visible; run `pnpm status` shortly.");
process.exit(1);
