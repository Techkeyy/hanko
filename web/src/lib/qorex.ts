// QoreX native signArbitrary (SPIKES.md section 2). The contract's view helper gives the digest;
// QoreX signs "qorechain-msg-v1|qorechain-diana|<0x hex digest>" and we pass the ML-DSA-87 half to the contract.
// The actor is the NATIVE QoreX account (qor1 -> 0x). The wagmi EVM account is only a possible submitter.
import { toEvmAddress } from "@qorechain/evm";
import { decodeAbiParameters, encodeFunctionData, type Address } from "viem";
import { publicClient } from "./chain";
import { base64ToHex } from "./util";

const NATIVE_CHAIN = "qorechain-diana";
const PQC_KEY_STATUS = "0x0000000000000000000000000000000000000a02" as const;

interface QorexNative {
  enable(chainId: string): Promise<void>;
  getKey(chainId: string): Promise<{ bech32Address: string }>;
  signArbitrary(chainId: string, signer: string, data: string): Promise<{ pq?: { signature: string }; signatureType?: string }>;
  capabilities?: string[];
}

function native(): QorexNative {
  const q = (window as unknown as { qorex?: { native?: QorexNative } }).qorex?.native;
  if (!q) throw new Error("QoreX was not found in this browser. Open QoreX and reload.");
  return q;
}

export interface Actor {
  qor1: string;
  evm: Address;
}

/** The acting identity: the native QoreX account and its derived 0x address. */
export async function getActor(): Promise<Actor> {
  const n = native();
  await n.enable(NATIVE_CHAIN);
  const key = await n.getKey(NATIVE_CHAIN);
  return { qor1: key.bech32Address, evm: toEvmAddress(key.bech32Address) as Address };
}

const STATUS_ABI = [
  { type: "function", name: "pqcKeyStatus", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "bool" }, { type: "uint8" }, { type: "bytes" }, { type: "bool" }] },
] as const;

/** Throws a clear message if the actor has no ML-DSA key registered on QoreChain. */
export async function requirePqKey(actor: Address): Promise<void> {
  const r = await publicClient.call({ to: PQC_KEY_STATUS, data: encodeFunctionData({ abi: STATUS_ABI, functionName: "pqcKeyStatus", args: [actor] }) });
  const data = r.data;
  if (!data || data.length < 2 + 160 * 2) throw new Error("Can't reach QoreChain's post-quantum key check right now. Try again shortly.");
  const [registered] = decodeAbiParameters(STATUS_ABI[0].outputs, data);
  if (!registered) {
    throw new Error(
      "Your QoreX account has no post-quantum key on QoreChain yet, so it cannot sign Hanko actions. Make one transaction from QoreX (for example a small transfer) so QoreX registers the key, then retry.",
    );
  }
}

/** Signs a contract digest (hex string) with the actor's ML-DSA-87 key. Returns the signature as 0x hex. */
export async function signDigest(actor: Address, digest: string): Promise<`0x${string}`> {
  const n = native();
  if (n.capabilities && !n.capabilities.includes("signArbitrary")) {
    throw new Error("Your QoreX is too old to sign messages. Update QoreX and try again.");
  }
  const a = await getActor();
  if (a.evm.toLowerCase() !== actor.toLowerCase()) throw new Error("QoreX switched account. Reload the page.");
  await requirePqKey(actor);
  const sig = await n.signArbitrary(NATIVE_CHAIN, a.qor1, digest.toLowerCase());
  if (!sig.pq?.signature) throw new Error("QoreX did not return a post-quantum signature.");
  return base64ToHex(sig.pq.signature);
}
