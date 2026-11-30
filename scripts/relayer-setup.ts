// Creates the Hanko relayer account (scripts/.env.relayer, git-ignored), funds it from the deployer and registers its ML-DSA key.
// Prints addresses only, never the mnemonic. Idempotent.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { bank, buildRegisterPqcKeyMsg, clearPqcStatusCache, derivePqcCanonical, deriveUnifiedAccount, fetchPqcStatus, generateMnemonic, signProofOfPossession } from "@qorechain/sdk";
import { CHAIN_ID, REST, big, broadcast, loadAccount, uqorBalance } from "./lib.ts";

const P = fileURLToPath(new URL("./.env.relayer", import.meta.url));
let mnemonic: string;
if (existsSync(P) && /^MNEMONIC=/m.test(readFileSync(P, "utf8"))) {
  mnemonic = readFileSync(P, "utf8").split(/\r?\n/).find((l) => l.startsWith("MNEMONIC="))!.slice(9).trim().replace(/^"|"$/g, "");
} else {
  mnemonic = generateMnemonic(256);
  writeFileSync(P, `MNEMONIC="${mnemonic}"\n`, { mode: 0o600 });
}
const relayer = await deriveUnifiedAccount(mnemonic);
console.log(`relayer qor1: ${relayer.cosmos}\nrelayer evm:  ${relayer.evm}`);

if ((await uqorBalance(relayer.cosmos)) < 20_000_000n) {
  const dep = await loadAccount();
  const res = await broadcast(dep, [bank.send({ fromAddress: dep.cosmos, toAddress: relayer.cosmos, amount: [{ denom: "uqor", amount: "30000000" }] })]);
  if (res.code) throw new Error(`fund failed: ${JSON.stringify(res, big).slice(0, 300)}`);
  console.log(`funded 30 QOR: ${res.transactionHash ?? res.txhash}`);
  await new Promise((r) => setTimeout(r, 5000));
}
if (!(await fetchPqcStatus({ rest: REST, address: relayer.cosmos })).registered) {
  const pqcKeypair = derivePqcCanonical(relayer.cosmos, mnemonic);
  const proofOfPossession = signProofOfPossession({ chainId: CHAIN_ID, account: relayer.cosmos, keypair: pqcKeypair });
  const res = await broadcast(relayer, [buildRegisterPqcKeyMsg(relayer.cosmos, { pqcKeypair, proofOfPossession })]);
  if (res.code) throw new Error(`register failed: ${JSON.stringify(res, big).slice(0, 300)}`);
  console.log(`registered PQ key: ${res.transactionHash ?? res.txhash}`);
  clearPqcStatusCache();
}
console.log(`balance uqor: ${await uqorBalance(relayer.cosmos)}`);
