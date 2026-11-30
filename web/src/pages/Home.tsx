import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { RpcDown, Stamp } from "../components/ui";
import { HANKO_ADDRESS } from "../config";
import { fetchLogs } from "../lib/chain";

interface Row {
  id: bigint;
  question: string;
}

export default function Home() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [down, setDown] = useState(false);

  useEffect(() => {
    if (!HANKO_ADDRESS) return;
    let live = true;
    fetchLogs("PollCreated")
      .then((logs) => {
        if (!live) return;
        const r = logs.map((l) => ({ id: l.args.pollId as bigint, question: l.args.question as string }));
        r.sort((a, b) => (a.id < b.id ? 1 : -1));
        setRows(r.slice(0, 6));
      })
      .catch(() => live && setDown(true));
    return () => {
      live = false;
    };
  }, []);

  return (
    <>
      <section className="hero">
        <div className="row" style={{ marginBottom: 14 }}>
          <Stamp size={64} />
        </div>
        <h1>Secret ballots that stay secret after Q-Day</h1>
        <p className="lead">
          Votes are sealed in your browser with post-quantum encryption. Only totals are ever published, and never who voted for what.
        </p>
        <div className="row">
          <Link className="btn primary" to="/new">
            Create a poll
          </Link>
          <Link className="btn" to="/keys">
            Become a keyholder
          </Link>
        </div>
      </section>

      <ol className="steps">
        <li>
          <b>Seal</b>
          <span className="muted">You pick an option. Your browser locks it and signs with your QoreX key.</span>
        </li>
        <li>
          <b>Count</b>
          <span className="muted">After the poll closes, two of three keyholders open the votes together and count.</span>
        </li>
        <li>
          <b>Verify</b>
          <span className="muted">The chain checks their signed totals. You can confirm your ballot was included.</span>
        </li>
      </ol>

      <h2>Recent polls</h2>
      {down && <RpcDown />}
      {!HANKO_ADDRESS && <p className="muted">Polls will appear here once Hanko is deployed.</p>}
      {HANKO_ADDRESS && !down && rows === null && <p className="muted">Loading polls…</p>}
      {rows && rows.length === 0 && <p className="muted">No polls yet. Be the first.</p>}
      {rows && rows.length > 0 && (
        <ul className="plain">
          {rows.map((r) => (
            <li key={r.id.toString()}>
              <Link to={`/p/${r.id}`}>{r.question}</Link>
              <span className="muted num">#{r.id.toString()}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
