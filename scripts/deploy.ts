import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fetchPqcStatus, openEvmWindowMsg } from "@qorechain/sdk";
import { bytesToString, hexToBytes } from "viem";
import {
  ARTIFACT_PATH, CHAIN_ID, DEPLOYMENT_PATH, EVM_CHAIN_ID, REST, addrLink, big, broadcast, loadAccount,
  publicClient, txLink, uqorBalance, walletClientOf, writeJson,
} from "./lib.ts";

const account = await loadAccount();
console.log(`deployer: ${account.cosmos} / ${account.evm}`);
if ((await uqorBalance(account.cosmos)) === 0n) {
  console.error("Balance is 0 QOR. Fund the deployer from the faucet first.");
  process.exit(1);
}
if (!(await fetchPqcStatus({ rest: REST, address: account.cosmos })).registered) {
  console.error("No ML-DSA-87 key registered. Run `pnpm setup-account` first.");
  process.exit(1);
}
const artifact = JSON.parse(readFileSync(ARTIFACT_PATH, "utf8"));

// 1. Unscoped EVM window (no allowedTargets: contract creation is refused under a scope).
//    Minimal: 300 blocks, 3 txs. maxValue is a cap on value + fees, in uqor.
const win = await broadcast(account, [
  openEvmWindowMsg({ sender: account.cosmos, blocks: 300, maxTxs: 3, maxValue: "1000000000" }),
]);
if (win.code) throw new Error(`open window failed: ${JSON.stringify(win, big).slice(0, 500)}`);
console.log(`window tx: ${txLink(win.transactionHash ?? win.txhash)}`);

// 2. Deploy (explicit gas; Diana floors receipt gasUsed at 50% of the limit).
const hash = await walletClientOf(account).deployContract({
  abi: artifact.abi,
  bytecode: artifact.bytecode.object,
  args: [CHAIN_ID],
  gas: 6_000_000n,
});
console.log(`deploy tx: ${txLink(hash)}`);
const receipt = await publicClient.waitForTransactionReceipt({ hash });
if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`deploy failed: status ${receipt.status}`);
const address = receipt.contractAddress;

// 3. Verify code exists and the constructor chain id produced the expected signing prefix.
const code = await publicClient.getCode({ address });
if (!code || code === "0x") throw new Error("no code at deployed address");
const zero = `0x${"00".repeat(32)}` as const;
const ret = (await publicClient.readContract({
  address, abi: artifact.abi, functionName: "signArbitraryBytes", args: [zero],
})) as `0x${string}`;
const got = bytesToString(hexToBytes(ret));
const expected = `qorechain-msg-v1|${CHAIN_ID}|${zero}`;
if (got !== expected) throw new Error(`signArbitraryBytes mismatch: ${got}`);
console.log(`signArbitraryBytes OK: ${got}`);

let commit = "unknown";
try {
  commit = execSync("git rev-parse HEAD", { cwd: fileURLToPath(new URL("..", import.meta.url)) }).toString().trim();
} catch {
  // keep "unknown"
}
writeJson(DEPLOYMENT_PATH, {
  address, deployBlock: receipt.blockNumber, txHash: hash, chainId: EVM_CHAIN_ID, deployer: account.evm, commit,
});
console.log(`contract: ${addrLink(address)}\nwrote deployments/diana.json`);
