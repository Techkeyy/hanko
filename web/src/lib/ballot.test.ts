import { describe, expect, it } from "vitest";
import { generateSealKeys, type SealKeyPair } from "@qorechain/qoreseal";
import {
  buildResharePayload,
  countBallots,
  openMyShares,
  openResharePayload,
  sealVote,
  type BallotInput,
  type PollCtx,
} from "./ballot";

const ctx: PollCtx = { chainId: 9800, contract: "0xAbCdEf0000000000000000000000000000000001", pollId: 7 };
const OPTIONS = 3;
const voters = ["0x" + "1".repeat(40), "0x" + "2".repeat(40), "0x" + "3".repeat(40), "0x" + "4".repeat(40), "0x" + "5".repeat(40)];

const khs: SealKeyPair[] = [generateSealKeys(), generateSealKeys(), generateSealKeys()];
const kemKeys = khs.map((k) => k.mlkemPublicKey) as [Uint8Array, Uint8Array, Uint8Array];

async function buildBallots(): Promise<BallotInput[]> {
  const out: BallotInput[] = [];
  let id = 1;
  const cast = async (voter: string, option: number, c = ctx) => {
    const s = await sealVote({ ctx: c, voter, option, kemKeys });
    out.push({ ballotId: id++, voter, ciphertext: s.ciphertext, envelopes: s.envelopes });
  };
  await cast(voters[0], 0);
  await cast(voters[1], 1);
  await cast(voters[2], 2);
  await cast(voters[3], 0); // will re-vote
  await cast(voters[3], 1); // latest: option 1
  // malformed ballot from voter 5: random garbage ciphertext with valid envelopes of a different ballot
  const s = await sealVote({ ctx, voter: voters[4], option: 0, kemKeys });
  out.push({ ballotId: id++, voter: voters[4], ciphertext: new Uint8Array(40).fill(7), envelopes: s.envelopes });
  return out;
}

async function countWith(a: number, b: number, ballots: BallotInput[], c: PollCtx = ctx) {
  const mine = new Map(openMyShares({ ctx: c, khIndex: a, keys: khs[a], ballots }).map((x) => [x.b, x.s]));
  const payload = buildResharePayload({ ctx: c, khIndex: b, items: openMyShares({ ctx: c, khIndex: b, keys: khs[b], ballots }), kemKeys });
  const other = openResharePayload({ ctx: c, fromIndex: b, keys: khs[a], payload });
  return countBallots({ ctx: c, optionCount: OPTIONS, ballots, myShares: mine, otherShares: other });
}

describe("ballot crypto", () => {
  it("any keyholder pair counts the same totals (incl. re-vote and a malformed ballot)", async () => {
    const ballots = await buildBallots();
    const expected = { totals: [1, 2, 1], spoiled: 1 };
    for (const [a, b] of [[0, 1], [0, 2], [1, 2], [1, 0], [2, 1]]) {
      expect(await countWith(a, b, ballots)).toEqual(expected);
    }
  });

  it("a single keyholder alone cannot decrypt (own share only)", async () => {
    const ballots = await buildBallots();
    const mine = new Map(openMyShares({ ctx, khIndex: 0, keys: khs[0], ballots }).map((x) => [x.b, x.s]));
    const r = await countBallots({ ctx, optionCount: OPTIONS, ballots, myShares: mine, otherShares: new Map() });
    expect(r.totals).toEqual([0, 0, 0]);
    expect(r.spoiled).toBe(5);
    // the same share twice is not a second share
    const r2 = await countBallots({ ctx, optionCount: OPTIONS, ballots, myShares: mine, otherShares: mine });
    expect(r2.totals).toEqual([0, 0, 0]);
  });

  it("a keyholder cannot open another keyholder's envelope", async () => {
    const ballots = await buildBallots();
    const wrong = openMyShares({ ctx, khIndex: 0, keys: khs[1], ballots }); // kh1 key on kh0's AAD+slot
    expect(wrong).toEqual([]);
  });

  it("a ballot moved to another poll or voter fails and is counted as spoiled", async () => {
    const ballots = await buildBallots();
    const otherPoll: PollCtx = { ...ctx, pollId: 8 };
    expect(openMyShares({ ctx: otherPoll, khIndex: 0, keys: khs[0], ballots })).toEqual([]);
    const moved = ballots.map((b) => ({ ...b, voter: b.voter === voters[0] ? voters[4] : b.voter }));
    const r = await countWith(0, 1, moved.filter((b) => b.voter === voters[4] && b.ballotId === 1));
    expect(r).toEqual({ totals: [0, 0, 0], spoiled: 1 });
  });

  it("ciphertext bound to the voter: right shares but wrong voter in AAD is spoiled", async () => {
    const ballots = await buildBallots();
    const mine = new Map(openMyShares({ ctx, khIndex: 0, keys: khs[0], ballots }).map((x) => [x.b, x.s]));
    const other = new Map(openMyShares({ ctx, khIndex: 1, keys: khs[1], ballots }).map((x) => [x.b, x.s]));
    const swapped = ballots.map((b) => (b.ballotId === 1 ? { ...b, voter: voters[4] } : b));
    const r = await countBallots({ ctx, optionCount: OPTIONS, ballots: swapped, myShares: mine, otherShares: other });
    // ballot 1 now attributed to voter 5 whose latest ballot is 6 (malformed): voter 5 spoiled, voter 1 gone
    expect(r.totals.reduce((a, b) => a + b, 0) + r.spoiled).toBe(4);
  });

  it("an option out of range is spoiled", async () => {
    const s = await sealVote({ ctx, voter: voters[0], option: 9, kemKeys });
    const ballots: BallotInput[] = [{ ballotId: 1, voter: voters[0], ciphertext: s.ciphertext, envelopes: s.envelopes }];
    expect(await countWith(0, 2, ballots)).toEqual({ totals: [0, 0, 0], spoiled: 1 });
  });

  it("the reshare payload only opens for the other two keyholders", async () => {
    const ballots = await buildBallots();
    const payload = buildResharePayload({ ctx, khIndex: 0, items: openMyShares({ ctx, khIndex: 0, keys: khs[0], ballots }), kemKeys });
    expect(() => openResharePayload({ ctx, fromIndex: 0, keys: khs[0], payload })).toThrow();
    expect(openResharePayload({ ctx, fromIndex: 0, keys: khs[1], payload }).size).toBe(5);
    expect(openResharePayload({ ctx, fromIndex: 0, keys: khs[2], payload }).size).toBe(5);
    expect(() => openResharePayload({ ctx, fromIndex: 1, keys: khs[1], payload })).toThrow();
  });
});
