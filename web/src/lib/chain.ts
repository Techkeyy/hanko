import { createPublicClient, getAbiItem, http, type Abi, type AbiEvent, type Address, type Hex } from "viem";
import { qorechainTestnet } from "@qorechain/evm";
import { hankoAbi } from "../abi";
import { DEPLOY_BLOCK, HANKO_ADDRESS } from "../config";

export const publicClient = createPublicClient({ chain: qorechainTestnet, transport: http() });

export function need(): Address {
  if (!HANKO_ADDRESS) throw new Error("Hanko is not deployed yet");
  return HANKO_ADDRESS;
}

export function read<T = unknown>(functionName: string, args: readonly unknown[] = []): Promise<T> {
  return publicClient.readContract({ address: need(), abi: hankoAbi as Abi, functionName, args } as never) as Promise<T>;
}

export function isRpcDown(e: unknown): boolean {
  const m = String((e as { shortMessage?: string })?.shortMessage ?? (e as Error)?.message ?? e).toLowerCase();
  return /fetch|network|timeout|http request failed|unreachable|econn/.test(m) && !/revert|execution/.test(m);
}

export type HankoEventName = "PollCreated" | "BallotCast" | "Reshared" | "TallyPosted" | "Finalized" | "Disputed";
export interface LogRow {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  args: Record<string, any>;
  blockNumber: bigint;
  transactionHash: Hex;
  logIndex: number;
}

/** getLogs in 5,000-block chunks from the deploy block; halves the range on provider range errors. */
export async function fetchLogs(eventName: HankoEventName, args?: Record<string, unknown>): Promise<LogRow[]> {
  const address = need();
  const event = getAbiItem({ abi: hankoAbi, name: eventName }) as AbiEvent;
  const latest = await publicClient.getBlockNumber();
  const out: LogRow[] = [];
  let from = DEPLOY_BLOCK;
  let size = 5000n;
  while (from <= latest) {
    const to = from + size - 1n > latest ? latest : from + size - 1n;
    try {
      const logs = await publicClient.getLogs({ address, event, args: args as never, fromBlock: from, toBlock: to });
      out.push(...(logs as unknown as LogRow[]));
      from = to + 1n;
      if (size < 5000n) size *= 2n;
    } catch (e) {
      if (size > 50n && !isRpcDown(e)) size /= 2n;
      else throw e;
    }
  }
  return out;
}
