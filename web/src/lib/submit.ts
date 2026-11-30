// ONE place every transaction goes through. A relay fallback can be added here later without touching pages.
import { simulateContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import type { Abi, Address, Hex, TransactionReceipt } from "viem";
import { hankoAbi } from "../abi";
import { wagmiConfig } from "../wagmi";
import { need } from "./chain";

export interface Call {
  functionName: string;
  args: readonly unknown[];
  account: Address;
}
export type Phase = "idle" | "signing" | "wallet" | "confirming" | "done" | "failed";

export async function submit(call: Call, onPhase?: (p: Phase) => void): Promise<{ hash: Hex; receipt: TransactionReceipt }> {
  const address = need();
  onPhase?.("wallet");
  const req = { address, abi: hankoAbi as Abi, functionName: call.functionName, args: call.args, account: call.account };
  // simulate first: contract reverts show up as readable errors before QoreX opens
  const sim = await simulateContract(wagmiConfig, req as never);
  const hash = await writeContract(wagmiConfig, (sim as { request: unknown }).request as never);
  onPhase?.("confirming");
  const receipt = await waitForTransactionReceipt(wagmiConfig, { hash });
  if (receipt.status !== "success") throw new Error("The chain rejected the transaction. Nothing changed.");
  return { hash, receipt };
}
