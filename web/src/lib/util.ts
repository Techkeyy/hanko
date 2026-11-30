import { bytesToHex, hexToBytes, type Hex } from "viem";

export function base64ToHex(b64: string): Hex {
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return bytesToHex(u);
}
export const hexToU8 = (h: string) => hexToBytes(h as Hex);
export const u8ToHex = (u: Uint8Array) => bytesToHex(u);
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** Turn contract / wallet / RPC errors into plain language. */
export function friendly(e: unknown): string {
  const raw = String((e as { shortMessage?: string })?.shortMessage ?? (e as Error)?.message ?? e);
  const m = raw + " " + String((e as Error)?.message ?? "");
  if (/BadPqcSignature/.test(m)) return "This vote was replaced (or the signature is stale). Nothing changed. Reload the page and try again.";
  if (/NoPqKey/.test(m)) return "This account has no post-quantum key on QoreChain yet. Send any transaction from QoreX first, then retry.";
  if (/NotEligible/.test(m)) return "This account is not on the voter list for this poll.";
  if (/PollClosed/.test(m)) return "Voting has closed.";
  if (/PrecompileUnavailable/.test(m)) return "QoreChain's post-quantum checks are not available right now.";
  if (/KeyholderWithoutKemKey/.test(m)) return "One of the keyholders has not set up a key yet.";
  if (/TotalMismatch/.test(m)) return "The counts do not add up to the number of voters. Recount and try again.";
  if (/AlreadyPosted|AlreadyReshared/.test(m)) return "Already done for this poll.";
  if (/User rejected|rejected|denied|declin/i.test(m)) return "You declined in QoreX. Nothing changed.";
  if (/fetch|network|timeout|HTTP request failed/i.test(m)) return "Can't reach QoreChain. Check your connection and try again.";
  return raw.split("\n")[0].slice(0, 220);
}
