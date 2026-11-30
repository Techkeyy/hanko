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

/** Max blocks per getLogs on the public RPC (it rejects larger ranges). */
const CHUNK = 9000n;
/** Chunks fetched at once; the chain makes about one block a second, so a sequential scan grows slow fast. */
const PARALLEL = 8;

async function getRange(address: Address, event: AbiEvent, args: Record<string, unknown> | undefined, from: bigint, to: bigint): Promise<LogRow[]> {
  try {
    return (await publicClient.getLogs({ address, event, args: args as never, fromBlock: from, toBlock: to })) as unknown as LogRow[];
  } catch (e) {
    if (isRpcDown(e) || to - from < 50n) throw e;
    const mid = from + (to - from) / 2n; // provider range error: split and retry
    return [...(await getRange(address, event, args, from, mid)), ...(await getRange(address, event, args, mid + 1n, to))];
  }
}

/** getLogs from the deploy block in 9,000-block chunks, 8 in parallel, results in chain order. */
export async function fetchLogs(eventName: HankoEventName, args?: Record<string, unknown>): Promise<LogRow[]> {
  const address = need();
  const event = getAbiItem({ abi: hankoAbi, name: eventName }) as AbiEvent;
  const latest = await publicClient.getBlockNumber();
  const ranges: [bigint, bigint][] = [];
  for (let f = DEPLOY_BLOCK; f <= latest; f += CHUNK) ranges.push([f, f + CHUNK - 1n > latest ? latest : f + CHUNK - 1n]);
  const parts: LogRow[][] = new Array(ranges.length);
  let next = 0;
  const worker = async () => {
    while (next < ranges.length) {
      const i = next++;
      parts[i] = await getRange(address, event, args, ranges[i][0], ranges[i][1]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, ranges.length) }, worker));
  return parts.flat();
}
