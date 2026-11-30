// Read-only: pqcKeyStatus (0x...0a02) for an account that has sent EVM txs, plus a KEM registry read. No keys, no txs.
import { createPublicClient, http, parseAbi, decodeAbiParameters, encodeFunctionData } from "viem";
const RPC = "https://evm-testnet.qore.host", REST = "https://api-testnet.qore.host";
const PQC_KEY_STATUS = "0x0000000000000000000000000000000000000a02";
const abi = parseAbi(["function pqcKeyStatus(address) view returns (bool, uint8, bytes, bool)"]);
const pub = createPublicClient({ transport: http(RPC) });
// Lockstep deploy tx (from github.com/goat-dev8/lockstep README): its sender sent an EVM tx.
const tx = await pub.getTransaction({ hash: "0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf" });
const who = process.argv[2] ?? tx.from;
console.log("chainId", await pub.getChainId(), "| block", await pub.getBlockNumber(), "| address", who);
const res = await pub.call({ to: PQC_KEY_STATUS, data: encodeFunctionData({ abi, functionName: "pqcKeyStatus", args: [who] }) });
const raw = res.data ?? "0x";
console.log("returndata bytes:", (raw.length - 2) / 2, "(guard: < 160 means precompile inactive)");
if ((raw.length - 2) / 2 >= 160) {
  const [registered, algorithmId, pubkey, possessionProven] = decodeAbiParameters([{ type: "bool" }, { type: "uint8" }, { type: "bytes" }, { type: "bool" }], raw);
  console.log({ registered, algorithmId, pubkeyBytes: (pubkey.length - 2) / 2, possessionProven });
}
// inactive-precompile behaviour on an arbitrary address with no code (expect empty)
const empty = await pub.call({ to: "0x0000000000000000000000000000000000000a99", data: "0x" }).catch((e) => ({ err: e.shortMessage }));
console.log("non-precompile call returns:", JSON.stringify(empty));
// KEM registry (REST, CORS *): qor1 of a Lockstep member
const k = await (await fetch(`${REST}/qorechain/pqc/v1/kem/qor1xwuh0jju4vqrltdfwnhjlg4m32s8qt0z99g4yr`)).json();
console.log("KEM registry:", { found: k.found, algorithm_name: k.key?.algorithm_name, registered_height: k.key?.registered_height, public_key_b64_len: k.key?.public_key?.length });
