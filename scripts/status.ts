import { fetchEvmWindow, fetchPqcStatus } from "@qorechain/sdk";
import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";
import { PQC_PRECOMPILE, REST, addrLink, big, loadAccount, publicClient, uqorBalance } from "./lib.ts";

const account = await loadAccount();
console.log(`qor1: ${account.cosmos}\nEVM:  ${account.evm}\n${addrLink(account.evm)}`);

const uqor = await uqorBalance(account.cosmos);
console.log(`balance: ${Number(uqor) / 1e6} QOR (${uqor} uqor)${uqor === 0n ? "  <- needs faucet funds" : ""}`);

try {
  const s = await fetchPqcStatus({ rest: REST, address: account.cosmos });
  console.log(`PQ key (REST): registered=${s.registered} algorithmId=${s.algorithmId} possessionProven=${s.possessionProven}`);
} catch (e) {
  console.log(`PQ key (REST): ${(e as Error).message}`);
}

// Same read through the precompile 0x...0a02, guarding the empty-data (inactive) case.
try {
  const abi = parseAbi(["function pqcKeyStatus(address) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)"]);
  const r = await publicClient.call({
    to: PQC_PRECOMPILE,
    data: encodeFunctionData({ abi, functionName: "pqcKeyStatus", args: [account.evm as `0x${string}`] }),
  });
  const data = r.data ?? "0x";
  if ((data.length - 2) / 2 < 160) console.log("PQ key (precompile): inactive or empty answer");
  else {
    const [registered, algorithmId, pubkey, possessionProven] = decodeFunctionResult({ abi, functionName: "pqcKeyStatus", data });
    console.log(`PQ key (precompile): registered=${registered} algorithmId=${algorithmId} pubkeyBytes=${(pubkey.length - 2) / 2} possessionProven=${possessionProven}`);
  }
} catch (e) {
  console.log(`PQ key (precompile): ${(e as Error).message.split("\n")[0]}`);
}

try {
  const w = await fetchEvmWindow({ rest: REST, address: account.cosmos });
  console.log(`EVM window: ${JSON.stringify(w, big)}`);
} catch (e) {
  console.log(`EVM window: ${(e as Error).message}`);
}
