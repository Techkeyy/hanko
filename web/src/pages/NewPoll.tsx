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
  const valid =
    !!HANKO_ADDRESS &&
    question.trim().length > 0 &&
    optsClean.length >= 2 &&
    optsClean.every(Boolean) &&
    checks.every((c) => c === "ok") &&
    distinct &&
    votersOk;

  const create = () =>
    act.run(async (set) => {
      const block = await publicClient.getBlock();
      const closesAt = block.timestamp + BigInt(closeS);
      const keyholders = khs.map((k) => k.trim()) as [Address, Address, Address];
      const args = [account, question.trim(), optsClean, closesAt, BigInt(revealS), keyholders, voters] as const;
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
              </select>
            </div>
            <div>
              <label className="f" htmlFor="r" style={{ marginTop: 8 }}>Keyholders then have</label>
              <select id="r" value={revealS} onChange={(e) => setRevealS(+e.target.value)}>
                {REVEAL.map((c) => <option key={c.s} value={c.s}>{c.label}</option>)}
              </select>
            </div>
          </div>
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
