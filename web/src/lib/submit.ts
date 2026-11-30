// ONE place every transaction goes through. Default: Hanko's relay (/api/relay) submits the signed action and pays gas.
// Fallback: the user's own wallet (wagmi), only offered when the connected wallet address equals the actor.
import { simulateContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { toHex, type Abi, type Address, type Hex, type TransactionReceipt } from "viem";
import { hankoAbi } from "../abi";
import { wagmiConfig } from "../wagmi";
import { need, publicClient } from "./chain";

export interface Call {
  functionName: string;
  args: readonly unknown[];
  account: Address; // the actor
}
export type Phase = "idle" | "signing" | "wallet" | "confirming" | "done" | "failed";

export class RelayUnreachable extends Error {
  constructor() {
    super("Hanko's relay is unreachable.");
  }
}

let forceSelf = false;
export let lastActor: Address | null = null;
/** Next submit() sends through the user's own wallet instead of the relay. */
export const sendMyselfNext = () => {
  forceSelf = true;
};

const jsonArgs = (v: unknown): unknown =>
  typeof v === "bigint" ? v.toString() : Array.isArray(v) ? v.map(jsonArgs) : v instanceof Uint8Array ? toHex(v) : v;

async function viaRelay(call: Call): Promise<Hex> {
  let res: Response;
  try {
    res = await fetch("/api/relay", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fn: call.functionName, args: jsonArgs(call.args) }),
    });
  } catch {
    throw new RelayUnreachable();
  }
  let body: { txHash?: Hex; error?: string; reverted?: boolean } = {};
  try {
    body = await res.json();
  } catch {
    /* non-JSON (e.g. 404 on a dev server, 5xx page) */
  }
  if (res.ok && body.txHash) return body.txHash;
  if (res.status === 400 && body.error) throw new Error(body.error); // contract revert name; nothing was sent
  if (res.status === 429) throw new Error("Too many requests. Wait a minute and try again.");
  throw new RelayUnreachable();
}

async function viaWallet(call: Call): Promise<Hex> {
  const req = { address: need(), abi: hankoAbi as Abi, functionName: call.functionName, args: call.args, account: call.account };
  const sim = await simulateContract(wagmiConfig, req as never);
  return writeContract(wagmiConfig, (sim as { request: unknown }).request as never);
}

export async function submit(call: Call, onPhase?: (p: Phase) => void): Promise<{ hash: Hex; receipt: TransactionReceipt }> {
  need();
  lastActor = call.account;
  const self = forceSelf;
  forceSelf = false;
  onPhase?.("wallet");
  const hash = self ? await viaWallet(call) : await viaRelay(call);
  onPhase?.("confirming");
  const receipt = self ? await waitForTransactionReceipt(wagmiConfig, { hash }) : await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== "success") throw new Error("The chain rejected the transaction. Nothing changed.");
  return { hash, receipt };
}
