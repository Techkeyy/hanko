import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { isAddress, parseEventLogs, type Address } from "viem";
import { hankoAbi } from "../abi";
import { NeedWallet, RelayNote, TxFlow } from "../components/ui";
import { HANKO_ADDRESS } from "../config";
import { publicClient, read } from "../lib/chain";
import { signDigest } from "../lib/qorex";
import { submit } from "../lib/submit";
import { useAction } from "../lib/useAction";

const CLOSE = [
  { label: "10 minutes", s: 600 },
  { label: "1 hour", s: 3600 },
  { label: "1 day", s: 86400 },
];
const REVEAL = [
  { label: "10 minutes", s: 600 },
  { label: "1 hour", s: 3600 },
  { label: "1 day", s: 86400 },
];
const CUSTOM = -1;
/** Contract bounds for the counting window (Hanko.sol MIN/MAX_REVEAL_WINDOW). */
const REVEAL_MIN = 600;
const REVEAL_MAX = 7 * 86400;
const UNIT = { minutes: 60, hours: 3600, days: 86400 } as const;
type Unit = keyof typeof UNIT;

/** "2026-12-01T14:30" for a datetime-local input, in local time. */
function localInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
const fmt = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
function span(s: number) {
  if (s % 86400 === 0) return `${s / 86400} day${s === 86400 ? "" : "s"}`;
  if (s % 3600 === 0) return `${s / 3600} hour${s === 3600 ? "" : "s"}`;
  return `${Math.round(s / 60)} minutes`;
}

type Check = "idle" | "checking" | "ok" | "no" | "bad";

export default function NewPoll() {
  return <NeedWallet>{(account) => <Form account={account} />}</NeedWallet>;
}

function Form({ account }: { account: Address }) {
  const nav = useNavigate();
  const act = useAction();
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [closeS, setCloseS] = useState(3600);
  const [revealS, setRevealS] = useState(3600);
  const [closeAt, setCloseAt] = useState(() => localInput(new Date(Date.now() + 2 * 86400e3)));
  const [revealN, setRevealN] = useState("2");
  const [revealU, setRevealU] = useState<Unit>("hours");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const [khs, setKhs] = useState(["", "", ""]);
  const [checks, setChecks] = useState<Check[]>(["idle", "idle", "idle"]);
  const [anyone, setAnyone] = useState(true);
  const [voterText, setVoterText] = useState("");

  useEffect(() => {
    if (!HANKO_ADDRESS) return;
    let live = true;
    khs.forEach((a, i) => {
      const v = a.trim();
      const set = (c: Check) => live && setChecks((p) => p.map((x, j) => (j === i ? c : x)));
      if (!v) return set("idle");
      if (!isAddress(v)) return set("bad");
      set("checking");
      read<string>("kemKeyOf", [v])
        .then((k) => set(k && k !== "0x" ? "ok" : "no"))
        .catch(() => set("idle"));
    });
    return () => {
      live = false;
    };
  }, [khs]);

  const voters = anyone ? [] : voterText.split(/[\s,;]+/).filter(Boolean);
  const votersOk = anyone || (voters.length > 0 && voters.every((v) => isAddress(v)));
  const khLower = khs.map((k) => k.trim().toLowerCase());
  const distinct = new Set(khLower).size === 3;
  const optsClean = options.map((o) => o.trim());

  // Deadlines: presets or custom. Custom close is a wall-clock time; custom window is n x unit.
  const closeMs = closeS === CUSTOM ? new Date(closeAt).getTime() : now + closeS * 1000;
  const closeOk = Number.isFinite(closeMs) && closeMs >= now + 5 * 60e3;
  const revealSec = revealS === CUSTOM ? Math.round(Number(revealN) * UNIT[revealU]) : revealS;
  const revealOk = Number.isFinite(revealSec) && revealSec >= REVEAL_MIN && revealSec <= REVEAL_MAX;
  const valid =
    !!HANKO_ADDRESS &&
    question.trim().length > 0 &&
    optsClean.length >= 2 &&
    optsClean.every(Boolean) &&
    checks.every((c) => c === "ok") &&
    distinct &&
    votersOk &&
    closeOk &&
    revealOk;

  const create = () =>
    act.run(async (set) => {
      const block = await publicClient.getBlock();
      const closesAt = closeS === CUSTOM ? BigInt(Math.floor(new Date(closeAt).getTime() / 1000)) : block.timestamp + BigInt(closeS);
      if (closesAt <= block.timestamp + 60n) throw new Error("The closing time has passed. Pick a later time.");
      const keyholders = khs.map((k) => k.trim()) as [Address, Address, Address];
      const args = [account, question.trim(), optsClean, closesAt, BigInt(revealSec), keyholders, voters] as const;
      const digest = await read<string>("pollDigest", args.slice(0, 7) as never);
      const sig = await signDigest(account, digest);
      const { receipt } = await submit({ functionName: "createPoll", args: [...args, sig], account }, set);
      const ev = parseEventLogs({ abi: hankoAbi, logs: receipt.logs, eventName: "PollCreated" })[0];
      const id = (ev?.args as { pollId?: bigint } | undefined)?.pollId;
      if (id === undefined) throw new Error("Poll created, but its number could not be read. Check the home page.");
      nav(`/p/${id}?new=1`);
    });

  const mark = (c: Check) =>
    c === "ok" ? <span className="chk">✓ ready</span> : c === "no" ? <span className="bad">✗ has not set up a key</span> : c === "bad" ? <span className="bad">✗ not an address</span> : c === "checking" ? <span className="muted">checking…</span> : null;

  return (
    <>
      <p className="kicker">A new sealed poll</p>
      <h1>Create a poll</h1>
      <p className="muted" style={{ fontSize: "1.125rem", maxWidth: "38em" }}>
        Draft the question, name three keyholders, and open it. Voters seal their ballots in the browser.
      </p>

      <div className="sheet ballot" style={{ paddingTop: 36 }}>
        <label className="f" htmlFor="q" style={{ marginTop: 0 }}>Question</label>
        <input id="q" type="text" className="q-input" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={200} placeholder="Which proposal should we fund?" />

        <div className="doc-sec">
          <h3>Options (2 to 10)</h3>
          {options.map((o, i) => (
            <div className="opt-row" key={i}>
              <span className="no num" aria-hidden="true">{i + 1}</span>
              <input type="text" aria-label={`Option ${i + 1}`} value={o} maxLength={100} onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))} placeholder={`Option ${i + 1}`} />
              {options.length > 2 && (
                <button className="btn small" aria-label="Remove option" onClick={() => setOptions(options.filter((_, j) => j !== i))}>
                  Remove
                </button>
              )}
            </div>
          ))}
          {options.length < 10 && (
            <button className="btn small" onClick={() => setOptions([...options, ""])}>
              Add option
            </button>
          )}
        </div>

        <div className="doc-sec">
          <h3>Deadlines</h3>
          <div className="cols2">
            <div>
              <label className="f" htmlFor="c" style={{ marginTop: 8 }}>Voting closes in</label>
              <select id="c" value={closeS} onChange={(e) => setCloseS(+e.target.value)}>
                {CLOSE.map((c) => <option key={c.s} value={c.s}>{c.label}</option>)}
                <option value={CUSTOM}>Pick a date and time…</option>
              </select>
              {closeS === CUSTOM && (
                <input type="datetime-local" aria-label="Voting closes at" value={closeAt} min={localInput(new Date(now + 5 * 60e3))} onChange={(e) => setCloseAt(e.target.value)} style={{ marginTop: 8 }} />
              )}
              <p className="small muted" style={{ marginTop: 6 }}>Until then voters can vote and change their vote. After it, no one can.</p>
              {!closeOk && <p className="small bad">Pick a time at least 5 minutes from now.</p>}
            </div>
            <div>
              <label className="f" htmlFor="r" style={{ marginTop: 8 }}>Keyholders then have</label>
              <select id="r" value={revealS} onChange={(e) => setRevealS(+e.target.value)}>
                {REVEAL.map((c) => <option key={c.s} value={c.s}>{c.label}</option>)}
                <option value={CUSTOM}>Custom…</option>
              </select>
              {revealS === CUSTOM && (
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <input type="number" aria-label="Counting window length" min={1} step={1} value={revealN} onChange={(e) => setRevealN(e.target.value)} style={{ width: "6em" }} />
                  <select aria-label="Counting window unit" value={revealU} onChange={(e) => setRevealU(e.target.value as Unit)}>
                    <option value="minutes">minutes</option>
                    <option value="hours">hours</option>
                    <option value="days">days</option>
                  </select>
                </div>
              )}
              <p className="small muted" style={{ marginTop: 6 }}>Time to count after voting closes. Two keyholders must share their parts and sign matching totals in this window, or the poll ends as "Could not count".</p>
              {!revealOk ? (
                <p className="small bad">Between 10 minutes and 7 days.</p>
              ) : revealSec < 3600 ? (
                <p className="small bad">Under an hour is easy to miss. Make sure two keyholders are ready right at closing.</p>
              ) : null}
            </div>
          </div>
          {closeOk && revealOk && (
            <p className="small" style={{ marginTop: 12 }}>
              Voting closes <b>{fmt(closeMs)}</b>. Counting must finish by <b>{fmt(closeMs + revealSec * 1000)}</b> ({span(revealSec)} later).
            </p>
          )}
        </div>

        <div className="doc-sec">
          <h3>Three keyholders</h3>
          <p className="muted small">They count the votes; two of three must agree. Each must have set up their key on the Keyholder page first.</p>
          {khs.map((k, i) => (
            <div key={i} className="kh-row">
              <label className="f" htmlFor={`k${i}`} style={{ marginTop: 8 }}>Keyholder {i + 1} address</label>
              <input id={`k${i}`} type="text" className="mono" value={k} placeholder="0x…" onChange={(e) => setKhs(khs.map((x, j) => (j === i ? e.target.value : x)))} />
              <div className="kh-state" aria-live="polite">{mark(checks[i])}</div>
            </div>
          ))}
          {!distinct && khs.every((k) => k.trim()) && <p className="bad small">The three addresses must be different.</p>}
        </div>

        <div className="doc-sec">
          <h3>Who can vote</h3>
          <label className={"opt plain" + (anyone ? " sel" : "")} style={{ marginBottom: 10 }}>
            <input type="radio" name="v" checked={anyone} onChange={() => setAnyone(true)} />
            <span className="mark" aria-hidden="true" />
            <span className="txt">Anyone with a QoreX post-quantum key</span>
          </label>
          <label className={"opt plain" + (!anyone ? " sel" : "")}>
            <input type="radio" name="v" checked={!anyone} onChange={() => setAnyone(false)} />
            <span className="mark" aria-hidden="true" />
            <span className="txt">Only these addresses</span>
          </label>
          {!anyone && (
            <>
              <textarea className="mono" style={{ marginTop: 12 }} aria-label="Voter addresses" placeholder="One address per line" value={voterText} onChange={(e) => setVoterText(e.target.value)} />
              <div className="small">{voters.length} address(es) {voters.length > 0 && !votersOk && <span className="bad">some are not valid</span>}</div>
            </>
          )}
        </div>

        <div className="doc-sec">
          <RelayNote />
          <button className="btn primary big" disabled={!valid || act.busy} onClick={create}>
            Seal and open the poll
          </button>
          {!HANKO_ADDRESS && <p className="small muted">Available once Hanko is deployed.</p>}
          <TxFlow phase={act.phase} error={act.error} relayDown={act.relayDown} onRetry={create} />
        </div>
      </div>
    </>
  );
}
