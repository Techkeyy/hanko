import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import type { Address } from "viem";
import { useActor } from "../lib/actor";
import { useReveal } from "../components/motion";
import { SealRound } from "../components/Seal";
import { StatusSeal } from "../components/Status";
import { Details, NeedWallet, RelayNote, RpcDown, TxFlow } from "../components/ui";
import { CHAIN_ID, HANKO_ADDRESS } from "../config";
import {
  buildResharePayload,
  countBallots,
  openMyShares,
  openResharePayload,
  sealVote,
  type BallotInput,
  type CountResult,
  type PollCtx,
} from "../lib/ballot";
import { fetchLogs, isRpcDown, read } from "../lib/chain";
import { loadKey } from "../lib/keystore";
import { signDigest } from "../lib/qorex";
import { submit } from "../lib/submit";
import { useAction } from "../lib/useAction";
import { hexToU8, short, u8ToHex } from "../lib/util";

type Hex = `0x${string}`;
const STATUS = ["Open", "Counting", "Disputed", "Finalized", "CouldNotCount"] as const;
type StatusName = (typeof STATUS)[number];

interface PollData {
  question: string;
  options: string[];
  keyholders: [Address, Address, Address];
  closesAt: number;
  revealWindow: number;
  uniqueVoters: bigint;
  openPoll: boolean;
  optionCount: number;
  status: StatusName;
  reshared: boolean[];
  tallied: boolean[];
  tallyHashes: Hex[];
}

const ZERO32 = "0x" + "0".repeat(64);

async function loadPoll(id: bigint): Promise<PollData> {
  const [created, p, st] = await Promise.all([
    fetchLogs("PollCreated", { pollId: id }),
    read<any>("getPoll", [id]), // eslint-disable-line @typescript-eslint/no-explicit-any
    read<number>("status", [id]),
  ]);
  const ev = created[0]?.args;
  const khs = p.keyholders as [Address, Address, Address];
  const reshared = await Promise.all(khs.map((k) => read<boolean>("resharedBy", [id, k])));
  const hashes = await Promise.all(khs.map((k) => read<Hex>("tallyDigestOf", [id, k])));
  return {
    question: (ev?.question as string) ?? `Poll #${id}`,
    options: (ev?.options as string[]) ?? Array.from({ length: Number(p.optionCount) }, (_, i) => `Option ${i + 1}`),
    keyholders: khs,
    closesAt: Number(p.closesAt),
    revealWindow: Number(p.revealWindow),
    uniqueVoters: p.uniqueVoters as bigint,
    openPoll: p.openPoll as boolean,
    optionCount: Number(p.optionCount),
    status: STATUS[Number(st)],
    reshared,
    tallied: hashes.map((h) => h !== ZERO32),
    tallyHashes: hashes,
  };
}

export default function PollPage() {
  const { id: idParam } = useParams();
  const [sp] = useSearchParams();
  const id = useMemo(() => {
    try {
      return BigInt(idParam ?? "");
    } catch {
      return null;
    }
  }, [idParam]);
  const [poll, setPoll] = useState<PollData | null>(null);
  const [down, setDown] = useState(false);
  const [missing, setMissing] = useState(false);

  const refresh = useCallback(async () => {
    if (id === null || !HANKO_ADDRESS) return;
    try {
      setPoll(await loadPoll(id));
      setDown(false);
      setMissing(false);
    } catch (e) {
      if (isRpcDown(e)) setDown(true);
      else setMissing(true);
    }
  }, [id]);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 10000);
    return () => clearInterval(t);
  }, [refresh]);

  if (id === null) return <p>That is not a poll link.</p>;
  if (!HANKO_ADDRESS) return <p className="muted">Polls can be opened once Hanko is deployed.</p>;
  if (down && !poll) return <RpcDown />;
  if (missing) return <p>Poll #{idParam} was not found. <Link to="/">Back home</Link></p>;
  if (!poll) return <p className="muted">Loading poll…</p>;

  const ctx: PollCtx = { chainId: CHAIN_ID, contract: HANKO_ADDRESS, pollId: id };
  const link = `${window.location.origin}/p/${id}`;

  return (
    <>
      {down && <RpcDown />}
      {sp.get("new") && (
        <div className="note ok">
          Poll created. Share this link with voters: <span className="mono">{link}</span>{" "}
          <button className="btn small" onClick={() => void navigator.clipboard?.writeText(link)}>Copy</button>
        </div>
      )}
      <article className="sheet ballot">
        {poll.status === "Finalized" && (
          <div className="final-seal stamp-in">
            <SealRound size={104} label="Final" title="Final" />
          </div>
        )}
        <div className="sheet-head">
          <StatusSeal status={poll.status} />
          <span className="num">Poll No. {id.toString()}</span>
        </div>
        <h1>{poll.question}</h1>
        <p className="meta num">
          Poll #{id.toString()} · {poll.uniqueVoters.toString()} {poll.uniqueVoters === 1n ? "voter" : "voters"} (latest ballot each, sealed) ·{" "}
          {poll.status === "Open" ? `closes ${when(poll.closesAt)}` : `closed ${when(poll.closesAt)}`}
        </p>

        {poll.status === "Open" && <Vote ctx={ctx} poll={poll} id={id} onDone={refresh} />}
        {(poll.status === "Counting" || poll.status === "Disputed") && <Counting ctx={ctx} poll={poll} id={id} onDone={refresh} />}
        {poll.status === "Finalized" && <Results poll={poll} id={id} />}
        {poll.status === "CouldNotCount" && (
          <div className="sec">
            <h3>This poll could not be counted</h3>
            <p>
              The keyholders did not post matching totals in time. Nobody can open these votes now, so they stay sealed forever. No result was published.
            </p>
          </div>
        )}
      </article>

      <Details>
        <p className="mono">contract {HANKO_ADDRESS}</p>
        <p>
          Keyholders: {poll.keyholders.map((k, i) => (
            <span key={k} className="mono">
              {short(k)}
              {i < 2 ? ", " : ""}
            </span>
          ))}
          . Reveal window {Math.round(poll.revealWindow / 60)} min. Eligibility: {poll.openPoll ? "anyone with a registered post-quantum key" : "an address list"}.
          Ballots are stored on chain as ciphertext plus three sealed key shares; each action is authorised by an ML-DSA-87 signature.
        </p>
      </Details>
    </>
  );
}

function when(ts: number) {
  const d = ts * 1000 - Date.now();
  const m = Math.round(Math.abs(d) / 60000);
  const t = m >= 1440 ? `${Math.round(m / 1440)} d` : m >= 60 ? `${Math.round(m / 60)} h` : `${m} min`;
  return d > 0 ? `in ${t}` : `${t} ago`;
}

// ---------------------------------------------------------------- voting

function Vote({ ctx, poll, id, onDone }: { ctx: PollCtx; poll: PollData; id: bigint; onDone: () => void }) {
  return (
    <>
      <div className="note">Results are hidden until the keyholders count.</div>
      <NeedWallet>{(account) => <VoteForm ctx={ctx} poll={poll} id={id} account={account} onDone={onDone} />}</NeedWallet>
    </>
  );
}

function VoteForm({ ctx, poll, id, account, onDone }: { ctx: PollCtx; poll: PollData; id: bigint; account: Address; onDone: () => void }) {
  const [pick, setPick] = useState<number | null>(null);
  const [sealed, setSealed] = useState(false);
  const [prior, setPrior] = useState<bigint>(0n);
  const act = useAction();

  useEffect(() => {
    read<bigint>("latestBallot", [id, account]).then(setPrior).catch(() => undefined);
  }, [id, account, sealed]);

  const seal = () =>
    act.run(async (set) => {
      if (pick === null) return;
      const keys = await read<readonly Hex[]>("getPollKemKeys", [id]);
      const kemKeys = keys.map(hexToU8) as [Uint8Array, Uint8Array, Uint8Array];
      const b = await sealVote({ ctx, voter: account, option: pick, kemKeys });
      const ct = u8ToHex(b.ciphertext);
      const envs = b.envelopes.map(u8ToHex);
      // digest straight from the contract, right before signing (it binds a per-voter nonce)
      const digest = await read<string>("ballotDigest", [id, account, ct, envs]);
      const sig = await signDigest(account, digest);
      await submit({ functionName: "castBallot", args: [id, account, ct, envs, sig], account }, set);
      setSealed(true);
      onDone();
    });

  if (sealed && act.phase === "done") {
    return (
      <div className="sealed" role="status">
        <div className="stamp-in">
          <SealRound size={96} />
        </div>
        <div>
          <h2 style={{ marginBottom: 4 }}>Your vote is sealed</h2>
          <p className="muted" style={{ margin: 0 }}>
            Sealed and counted as your latest vote. Nobody can read it, not even us. You can change your vote until the poll closes.
          </p>
          <button className="btn small" style={{ marginTop: 10 }} onClick={() => { setSealed(false); setPick(null); act.reset(); }}>
            Change my vote
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="sec">
      {prior > 0n && <div className="note ok">You voted. You can change your vote until the poll closes.</div>}
      <h3>{prior > 0n ? "Change your vote" : "Your vote"}</h3>
      <div className="opts" role="radiogroup">
        {poll.options.map((o, i) => (
          <label key={i} className={"opt" + (pick === i ? " sel" : "")}>
            <input type="radio" name="opt" checked={pick === i} onChange={() => setPick(i)} />
            <span className="mark" aria-hidden="true">判</span>
            <span className="txt">{o}</span>
          </label>
        ))}
      </div>
      <RelayNote />
      <button className="btn primary" disabled={pick === null || act.busy} onClick={seal}>
        Seal my vote
      </button>
      <TxFlow phase={act.phase} error={act.error} relayDown={act.relayDown} onRetry={seal} />
      <Details>
        <p>
          Your choice is encrypted with a random key (AES-256-GCM). That key is split in three; each part is sealed to one keyholder with ML-KEM-1024. QoreX then
          signs the ballot with your ML-DSA-87 key.
        </p>
      </Details>
    </div>
  );
}

// ---------------------------------------------------------------- counting

function Counting({ ctx, poll, id, onDone }: { ctx: PollCtx; poll: PollData; id: bigint; onDone: () => void }) {
  const { actor } = useActor();
  const address = actor?.evm;
  const idx = address ? poll.keyholders.findIndex((k) => k.toLowerCase() === address.toLowerCase()) : -1;
  return (
    <>
      {poll.status === "Disputed" && (
        <div className="note err">
          Two keyholders posted different counts. The contract is waiting for the third to post. A result needs two matching counts.
        </div>
      )}
      <div className="sec">
        <h3>Keyholders</h3>
        <ul className="plain">
          {poll.keyholders.map((k, i) => (
            <li key={k}>
              <span>
                Keyholder {i + 1} <span className="mono muted">{short(k)}</span>
                {i === idx && " (you)"}
              </span>
              <span className="small">
                {poll.tallied[i] ? <span className="chk">counted ✓</span> : poll.reshared[i] ? <span className="chk">shared ✓</span> : <span className="muted">waiting…</span>}
              </span>
            </li>
          ))}
        </ul>
        {poll.status === "Disputed" && (
          <Details title="Posted counts (fingerprints)">
            {poll.tallyHashes.map((h, i) => (
              <p key={i} className="mono">k{i + 1}: {h === ZERO32 ? "not posted" : h}</p>
            ))}
          </Details>
        )}
      </div>
      {idx >= 0 ? (
        <KeyholderPanel ctx={ctx} poll={poll} id={id} idx={idx} account={address as Address} onDone={onDone} />
      ) : (
        <p className="muted sec">Results are hidden until the keyholders count. This page updates by itself.</p>
      )}
    </>
  );
}

function KeyholderPanel({ ctx, poll, id, idx, account, onDone }: { ctx: PollCtx; poll: PollData; id: bigint; idx: number; account: Address; onDone: () => void }) {
  const keys = useMemo(() => loadKey(HANKO_ADDRESS ?? "", account), [account]);
  const [ballots, setBallots] = useState<BallotInput[] | null>(null);
  const [reshares, setReshares] = useState<{ from: number; payload: Uint8Array }[]>([]);
  const [preview, setPreview] = useState<(CountResult & { from: number }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [kemKeys, setKemKeys] = useState<[Uint8Array, Uint8Array, Uint8Array] | null>(null);
  const a1 = useAction();
  const a2 = useAction();

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [bl, rl, kk] = await Promise.all([
          fetchLogs("BallotCast", { pollId: id }),
          fetchLogs("Reshared", { pollId: id }),
          read<readonly Hex[]>("getPollKemKeys", [id]),
        ]);
        if (!live) return;
        setBallots(
          bl.map((l) => ({
            ballotId: l.args.ballotId as bigint,
            voter: l.args.voter as string,
            ciphertext: hexToU8(l.args.ciphertext),
            envelopes: (l.args.envelopes as Hex[]).map(hexToU8) as [Uint8Array, Uint8Array, Uint8Array],
          })),
        );
        setReshares(
          rl
            .map((l) => ({ from: poll.keyholders.findIndex((k) => k.toLowerCase() === (l.args.keyholder as string).toLowerCase()), payload: hexToU8(l.args.payload) }))
            .filter((r) => r.from >= 0 && r.from !== idx),
        );
        setKemKeys(kk.map(hexToU8) as [Uint8Array, Uint8Array, Uint8Array]);
      } catch {
        if (live) setProblem("Can't reach QoreChain to load the ballots.");
      }
    })();
    return () => {
      live = false;
    };
  }, [id, idx, poll.reshared, poll.keyholders]);

  const keyMismatch = keys && kemKeys && u8ToHex(keys.mlkemPublicKey) !== u8ToHex(kemKeys[idx]);

  // counting preview once another keyholder has shared
  useEffect(() => {
    if (!keys || !ballots || reshares.length === 0 || keyMismatch) return;
    let live = true;
    (async () => {
      const mine = new Map(openMyShares({ ctx, khIndex: idx, keys, ballots }).map((x) => [x.b, x.s]));
      for (const r of reshares) {
        try {
          const other = openResharePayload({ ctx, fromIndex: r.from, keys, payload: r.payload });
          const res = await countBallots({ ctx, optionCount: poll.optionCount, ballots, myShares: mine, otherShares: other });
          if (live) setPreview({ ...res, from: r.from });
          return;
        } catch {
          /* try the next keyholder's payload */
        }
      }
      if (live) setProblem("The shared parts from the other keyholders could not be opened with your key.");
    })();
    return () => {
      live = false;
    };
  }, [keys, ballots, reshares, ctx.pollId, idx, poll.optionCount, keyMismatch]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!keys) {
    return (
      <div className="note err">
        You are keyholder {idx + 1} of this poll, but this browser has no key for it. <Link to="/keys">Restore your key from backup</Link>.
      </div>
    );
  }
  if (keyMismatch) {
    return <div className="note err">The key in this browser is not the one registered for this poll. Restore the right backup on the <Link to="/keys">Keyholder page</Link>.</div>;
  }

  const share = () =>
    a1.run(async (set) => {
      if (!ballots || !kemKeys) throw new Error("Ballots are still loading.");
      const items = openMyShares({ ctx, khIndex: idx, keys, ballots });
      const payload = u8ToHex(buildResharePayload({ ctx, khIndex: idx, items, kemKeys }));
      if ((payload.length - 2) / 2 > 64 * 1024) throw new Error("Too many ballots to share in one message.");
      const digest = await read<string>("reshareDigest", [id, account, payload]);
      const sig = await signDigest(account, digest);
      await submit({ functionName: "postReshares", args: [id, account, payload, sig], account }, set);
      onDone();
    });

  const tally = () =>
    a2.run(async (set) => {
      if (!preview) throw new Error("Nothing to sign yet.");
      const totals = preview.totals.map((t) => BigInt(t));
      const spoiled = BigInt(preview.spoiled);
      const digest = await read<string>("tallyDigest", [id, account, totals, spoiled]);
      const sig = await signDigest(account, digest);
      await submit({ functionName: "postTally", args: [id, account, totals, spoiled, sig], account }, set);
      onDone();
    });

  const sum = preview ? preview.totals.reduce((a, b) => a + b, 0) + preview.spoiled : 0;
  const sumOk = preview ? BigInt(sum) === poll.uniqueVoters : true;

  return (
    <div className="sec">
      <h3>You are a keyholder</h3>
      {problem && <div className="note err">{problem}</div>}
      <p className="small muted">{ballots ? `${ballots.length} ballot records loaded.` : "Loading ballots…"}</p>

      <ol className="rite" style={{ marginTop: 20 }}>
      <li className={"rite-step " + (poll.reshared[idx] ? "done" : "active")}>
      <span className="rn" aria-hidden="true">{poll.reshared[idx] ? "✓" : "1"}</span>
      <div>
      <h3>Step 1. Share my part</h3>
      {poll.reshared[idx] ? (
        <p className="chk">Done ✓</p>
      ) : (
        <>
          <p className="muted small">Opens your piece of each vote and re-seals it for the other two keyholders. Nothing is revealed publicly.</p>
          <RelayNote />
          <button className="btn primary" disabled={!ballots || a1.busy} onClick={share}>Share my part</button>
          <TxFlow phase={a1.phase} error={a1.error} relayDown={a1.relayDown} onRetry={share} />
        </>
      )}
      </div>
      </li>

      <li className={"rite-step " + (poll.tallied[idx] ? "done" : poll.reshared[idx] ? "active" : "locked")}>
      <span className="rn" aria-hidden="true">{poll.tallied[idx] ? "✓" : "2"}</span>
      <div>
      <h3>Step 2. Count and sign</h3>
      {poll.tallied[idx] ? (
        <p className="chk">You signed your count ✓</p>
      ) : !preview ? (
        <p className="muted small">Waiting for another keyholder to share their part.</p>
      ) : (
        <>
          <p className="small muted">You are about to sign this count:</p>
          <ul className="plain">
            {poll.options.map((o, i) => (
              <li key={i}><span>{o}</span><b className="num">{preview.totals[i]}</b></li>
            ))}
            <li><span>Could not be read (spoiled)</span><b className="num">{preview.spoiled}</b></li>
          </ul>
          {!sumOk && <div className="note err">This adds up to {sum}, but {poll.uniqueVoters.toString()} people voted. Do not sign; wait for the other keyholders.</div>}
          <RelayNote />
          <button className="btn primary" disabled={a2.busy || !sumOk} onClick={tally}>Count and sign</button>
          <TxFlow phase={a2.phase} error={a2.error} relayDown={a2.relayDown} onRetry={tally} />
        </>
      )}
      </div>
      </li>
      </ol>
    </div>
  );
}

// ---------------------------------------------------------------- results

function Results({ poll, id }: { poll: PollData; id: bigint }) {
  const [res, setRes] = useState<{ totals: bigint[]; spoiled: bigint } | null>(null);
  const [down, setDown] = useState(false);
  useEffect(() => {
    read<readonly [boolean, readonly bigint[], bigint]>("getResult", [id])
      .then(([, t, s]) => setRes({ totals: [...t], spoiled: s }))
      .catch(() => setDown(true));
  }, [id]);
  if (down) return <RpcDown />;
  if (!res) return <p className="muted sec">Loading result…</p>;
  const total = res.totals.reduce((a, b) => a + b, 0n);
  const max = res.totals.reduce((a, b) => (b > a ? b : a), 0n);
  return <ResultBody poll={poll} id={id} res={res} total={total} max={max} />;
}

function ResultBody({ poll, id, res, total, max }: { poll: PollData; id: bigint; res: { totals: bigint[]; spoiled: bigint }; total: bigint; max: bigint }) {
  const [ref, shown] = useReveal<HTMLDivElement>();
  return (
    <div className="sec">
      <h2>Result</h2>
      <div className={"bars" + (shown ? " in" : "")} ref={ref}>
      {poll.options.map((o, i) => {
        const v = res.totals[i] ?? 0n;
        const pct = total > 0n ? Number((v * 1000n) / total) / 10 : 0;
        return (
          <div key={i} className={"bar" + (v === max && max > 0n ? " win" : "")}>
            <div className="lbl"><span>{o}</span><span className="num">{v.toString()} · {pct}%</span></div>
            <div className="track"><div className="fill" style={{ "--w": pct / 100 } as CSSProperties} /></div>
          </div>
        );
      })}
      </div>
      {res.spoiled > 0n && <p className="small muted num">{res.spoiled.toString()} unreadable {res.spoiled === 1n ? "ballot" : "ballots"} (spoiled).</p>}
      <p style={{ marginTop: 16 }}><b>Individual votes were never published.</b></p>
      <NeedWallet>{(account) => <Included id={id} account={account} poll={poll} res={res} />}</NeedWallet>
    </div>
  );
}

function Included({ id, account, poll, res }: { id: bigint; account: Address; poll: PollData; res: { totals: bigint[]; spoiled: bigint } }) {
  const [ballot, setBallot] = useState<bigint | null>(null);
  const [asked, setAsked] = useState(false);
  const check = () => {
    setAsked(true);
    read<bigint>("latestBallot", [id, account]).then(setBallot).catch(() => setBallot(null));
  };
  const sum = res.totals.reduce((a, b) => a + b, 0n) + res.spoiled;
  return (
    <div style={{ marginTop: 12 }}>
      <button className="btn" onClick={check}>Was my ballot included?</button>
      <div aria-live="polite">
      {asked && ballot !== null && (
        ballot === 0n ? (
          <p className="note">This account did not cast a ballot in this poll.</p>
        ) : (
          <p className="receipt">
            <span className="chk">✓</span> Your latest ballot (#{ballot.toString()}) is the one counted. The chain checked that the published totals cover every voter:
            <span className="num"> {sum.toString()} counted = {poll.uniqueVoters.toString()} voters</span>.
          </p>
        )
      )}
      </div>
    </div>
  );
}
