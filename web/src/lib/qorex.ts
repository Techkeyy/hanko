// QoreX native signArbitrary (SPIKES.md section 2). The contract's view helper gives the digest;
// QoreX signs "qorechain-msg-v1|qorechain-diana|<0x hex digest>" and we pass the ML-DSA-87 half to the contract.
import { toEvmAddress } from "@qorechain/evm";
import { base64ToHex } from "./util";

const NATIVE_CHAIN = "qorechain-diana";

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

/** Signs a contract digest (hex string) with the account's ML-DSA-87 key. Returns the signature as 0x hex. */
export async function signDigest(account: string, digest: string): Promise<`0x${string}`> {
  const n = native();
  if (n.capabilities && !n.capabilities.includes("signArbitrary")) {
    throw new Error("Your QoreX is too old to sign messages. Update QoreX and try again.");
  }
  await n.enable(NATIVE_CHAIN);
  const key = await n.getKey(NATIVE_CHAIN);
  if (toEvmAddress(key.bech32Address).toLowerCase() !== account.toLowerCase()) {
    throw new Error("QoreX is on a different account than the one connected here. Switch account in QoreX.");
  }
  const sig = await n.signArbitrary(NATIVE_CHAIN, key.bech32Address, digest.toLowerCase());
  if (!sig.pq?.signature) throw new Error("QoreX did not return a post-quantum signature.");
  return base64ToHex(sig.pq.signature);
}
