// Pure ballot crypto for Hanko. No wallet, no network.
// Vote -> AES-GCM ciphertext; AES key -> Shamir 2-of-3; each share sealed (QoreSeal, pure ML-KEM-1024) to one keyholder.
import { open as sealOpen, seal, fromHex, toHex, type SealKeyPair, type SealRecipient } from "@qorechain/qoreseal";
import { combine, split } from "shamir-secret-sharing";

export const NATIVE_CHAIN_ID = "qorechain-diana";
export const PURPOSE_SHARE = "hanko-share-v1";
export const PURPOSE_RESHARE = "hanko-reshare-v1";

const enc = new TextEncoder();
const dec = new TextDecoder();

export interface PollCtx {
  chainId: number | string;
  contract: string;
  pollId: bigint | number | string;
}

export interface SealedBallot {
  ciphertext: Uint8Array;
  envelopes: [Uint8Array, Uint8Array, Uint8Array];
}

export interface BallotInput {
  ballotId: bigint | number | string;
  voter: string;
  ciphertext: Uint8Array;
  envelopes: readonly [Uint8Array, Uint8Array, Uint8Array];
}

export interface ResharePayloadItem {
  b: string; // ballotId (decimal)
  s: string; // share hex
}

export interface CountResult {
  totals: number[];
  spoiled: number;
}

const lc = (s: string) => s.toLowerCase();

export function ballotAad(ctx: PollCtx, voter: string): Uint8Array {
  return enc.encode(`hanko|ballot|${ctx.chainId}|${lc(ctx.contract)}|${ctx.pollId}|${lc(voter)}`);
}
export function shareAad(ctx: PollCtx, voter: string, khIndex: number): Uint8Array {
  return enc.encode(`hanko|ballot|${ctx.chainId}|${lc(ctx.contract)}|${ctx.pollId}|${lc(voter)}|kh${khIndex}`);
}
export function reshareAad(ctx: PollCtx, khIndex: number): Uint8Array {
  return enc.encode(`hanko|reshare|${ctx.chainId}|${lc(ctx.contract)}|${ctx.pollId}|kh${khIndex}`);
}

export function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

// Web Crypto in TS 5.7+ wants ArrayBuffer-backed views; copy to be safe.
const ab = (u: Uint8Array): ArrayBuffer => u.slice().buffer as ArrayBuffer;

async function aesEncrypt(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", ab(key), "AES-GCM", false, ["encrypt"]);
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: ab(iv), additionalData: ab(aad) }, k, ab(plaintext)));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv, 0);
  out.set(ct, 12);
  return out;
}

async function aesDecrypt(key: Uint8Array, data: Uint8Array, aad: Uint8Array): Promise<Uint8Array> {
  if (data.length < 12 + 16) throw new Error("ciphertext too short");
  const k = await crypto.subtle.importKey("raw", ab(key), "AES-GCM", false, ["decrypt"]);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: ab(data.slice(0, 12)), additionalData: ab(aad) },
    k,
    ab(data.slice(12)),
  );
  return new Uint8Array(pt);
}

/** A ML-KEM-1024 public key as a QoreSeal recipient (pure ML-KEM mode needs no X25519 key). */
export function recipientFromKemKey(mlkemPublicKey: Uint8Array): SealRecipient {
  return { mlkemPublicKey };
}

/** Seal one vote for the three keyholders. `kemKeys` are the poll's snapshot keys (getPollKemKeys). */
export async function sealVote(args: {
  ctx: PollCtx;
  voter: string;
  option: number;
  kemKeys: readonly [Uint8Array, Uint8Array, Uint8Array];
}): Promise<SealedBallot> {
  const { ctx, voter, option, kemKeys } = args;
  const plaintext = enc.encode(JSON.stringify({ o: option, n: toHex(randomBytes(16)) }));
  const key = randomBytes(32);
  const ciphertext = await aesEncrypt(key, plaintext, ballotAad(ctx, voter));
  const shares = await split(key, 3, 2);
  const envelopes = shares.map((share, i) =>
    seal({
      chainId: NATIVE_CHAIN_ID,
      purpose: PURPOSE_SHARE,
      recipients: [recipientFromKemKey(kemKeys[i])],
      plaintext: share,
      aad: shareAad(ctx, voter, i),
      mode: "mlkem",
    }),
  ) as [Uint8Array, Uint8Array, Uint8Array];
  return { ciphertext, envelopes };
}

/** Latest ballot per voter (highest ballotId wins; matches the contract's latestBallot). */
export function latestPerVoter(ballots: readonly BallotInput[]): BallotInput[] {
  const map = new Map<string, BallotInput>();
  for (const b of ballots) {
    const k = lc(b.voter);
    const prev = map.get(k);
    if (!prev || BigInt(b.ballotId) > BigInt(prev.ballotId)) map.set(k, b);
  }
  return [...map.values()].sort((a, b) => (BigInt(a.ballotId) < BigInt(b.ballotId) ? -1 : 1));
}

/** Keyholder `khIndex` opens its own share of every voter's latest ballot. Unopenable ballots are skipped. */
export function openMyShares(args: {
  ctx: PollCtx;
  khIndex: number;
  keys: SealKeyPair;
  ballots: readonly BallotInput[];
}): ResharePayloadItem[] {
  const out: ResharePayloadItem[] = [];
  for (const b of latestPerVoter(args.ballots)) {
    try {
      const share = sealOpen({
        chainId: NATIVE_CHAIN_ID,
        purpose: PURPOSE_SHARE,
        envelope: b.envelopes[args.khIndex],
        keys: args.keys,
        aad: shareAad(args.ctx, b.voter, args.khIndex),
      });
      out.push({ b: b.ballotId.toString(), s: toHex(share) });
    } catch {
      // spoiled for this keyholder: omit
    }
  }
  return out;
}

/** One multi-recipient envelope to the other two keyholders. */
export function buildResharePayload(args: {
  ctx: PollCtx;
  khIndex: number;
  items: ResharePayloadItem[];
  kemKeys: readonly [Uint8Array, Uint8Array, Uint8Array];
}): Uint8Array {
  const { ctx, khIndex, items, kemKeys } = args;
  const others = [0, 1, 2].filter((i) => i !== khIndex);
  return seal({
    chainId: NATIVE_CHAIN_ID,
    purpose: PURPOSE_RESHARE,
    recipients: others.map((i) => recipientFromKemKey(kemKeys[i])),
    plaintext: enc.encode(JSON.stringify(items)),
    aad: reshareAad(ctx, khIndex),
    mode: "mlkem",
  });
}

/** Opens another keyholder's reshare payload. Returns ballotId -> share hex. Throws if not for us / tampered. */
export function openResharePayload(args: {
  ctx: PollCtx;
  fromIndex: number;
  keys: SealKeyPair;
  payload: Uint8Array;
}): Map<string, string> {
  const pt = sealOpen({
    chainId: NATIVE_CHAIN_ID,
    purpose: PURPOSE_RESHARE,
    envelope: args.payload,
    keys: args.keys,
    aad: reshareAad(args.ctx, args.fromIndex),
  });
  const parsed = JSON.parse(dec.decode(pt)) as unknown;
  const map = new Map<string, string>();
  if (!Array.isArray(parsed)) throw new Error("bad reshare payload");
  for (const it of parsed) {
    if (it && typeof it.b === "string" && typeof it.s === "string") map.set(it.b, it.s);
  }
  return map;
}

/**
 * Count. `myShares` are our own opened shares (ballotId -> hex), `otherShares` those from one other keyholder.
 * Deterministic: every honest keyholder pair gets identical totals and spoiled.
 */
export async function countBallots(args: {
  ctx: PollCtx;
  optionCount: number;
  ballots: readonly BallotInput[];
  myShares: ReadonlyMap<string, string>;
  otherShares: ReadonlyMap<string, string>;
}): Promise<CountResult> {
  const totals = new Array<number>(args.optionCount).fill(0);
  let spoiled = 0;
  for (const b of latestPerVoter(args.ballots)) {
    const id = b.ballotId.toString();
    try {
      const a = args.myShares.get(id);
      const c = args.otherShares.get(id);
      if (!a || !c) throw new Error("missing share");
      const key = await combine([fromHex(a), fromHex(c)]);
      if (key.length !== 32) throw new Error("bad key");
      const pt = await aesDecrypt(key, b.ciphertext, ballotAad(args.ctx, b.voter));
      const v = JSON.parse(dec.decode(pt)) as { o?: unknown };
      const o = v?.o;
      if (typeof o !== "number" || !Number.isInteger(o) || o < 0 || o >= args.optionCount) throw new Error("bad option");
      totals[o]++;
    } catch {
      spoiled++;
    }
  }
  return { totals, spoiled };
}
