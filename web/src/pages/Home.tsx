import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Reveal, prefersReduced, useReveal } from "../components/motion";
import { SealRound } from "../components/Seal";
import { StatusSeal } from "../components/Status";
import Scrubber from "../components/Scrubber";
import Story from "../components/Story";
import { Identity, NotDeployed, RpcDown } from "../components/ui";
import { HANKO_ADDRESS } from "../config";
import { fetchLogs, read } from "../lib/chain";

const EXPLORER = "https://explore.qore.network";
const REPO = "https://github.com/Techkeyy/hanko";
const CONTRACT = "0x0527b51e3af8eeb53d63edaba32f2064c512af78";
const STATUS = ["Open", "Counting", "Disputed", "Finalized", "CouldNotCount"] as const;

interface Row {
  id: bigint;
  question: string;
  status: (typeof STATUS)[number] | null;
  totals: bigint[] | null;
}

export default function Home() {
  return (
    <main>
      <Hero />
      <div className="container">
        <NotDeployed />
        <Identity />
      </div>
      <section className="sec-land" aria-labelledby="h-harvest">
        <div className="container">
          <Reveal className="sec-head">
            <h2 id="h-harvest">Harvest now, read later</h2>
            <p>Someone can copy sealed ballots today and wait. Drag the year and watch what happens to each kind when quantum computers arrive.</p>
          </Reveal>
          <Scrubber />
        </div>
      </section>
      <section className="sec-land" aria-labelledby="h-life">
        <div className="container">
          <Reveal className="sec-head">
            <h2 id="h-life">The life of one ballot</h2>
            <p>Five steps from your click to a published total. At no point does anyone hold a readable vote alone.</p>
          </Reveal>
          <Story />
        </div>
      </section>
      <LivePolls />
      <ProofRegister />
      <Limits />
      <Colophon />
    </main>
  );
}

// ------------------------------------------------------------------ hero

function Hero() {
  const artRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = artRef.current;
    if (!el || prefersReduced()) return;
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => el.style.setProperty("--py", String(Math.min(window.scrollY, 500) * 0.03)));
    };
    window.addEventListener("scroll", on, { passive: true });
    return () => {
      window.removeEventListener("scroll", on);
      cancelAnimationFrame(raf);
    };
  }, []);
  return (
    <section className="hero">
      <div className="container hero-grid">
        <div>
          <p className="eyebrow rise">Post-quantum secret ballots · QoreChain testnet</p>
          <h1 className="rise d1">
            Seal the vote. Keep it sealed past <em>Q-Day.</em>
          </h1>
          <p className="lead rise d2">Votes are sealed in your browser with post-quantum encryption. Only the totals are ever published, never who voted for what.</p>
          <div className="hero-actions rise d3">
            <Link className="btn primary big" to="/new">
              Run a sealed vote
            </Link>
            <Link className="arrow-link" to="/p/2">
              See a vote that already finished <span aria-hidden="true">→</span>
            </Link>
          </div>
        </div>
        <div className="hero-art" ref={artRef}>
          <img src="/envelope.jpg" width={735} height={592} alt="Woodcut of a sealed envelope with a wax seal" />
          <div className="seal-pos" aria-hidden="true">
            <div className="seal-stamp">
              <div className="seal-bleed" />
              <SealRound size={200} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ live polls

function LivePolls() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [down, setDown] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!HANKO_ADDRESS) return;
    let live = true;
    setDown(false);
    fetchLogs("PollCreated")
      .then(async (logs) => {
        if (!live) return;
        const r = logs.map((l) => ({ id: l.args.pollId as bigint, question: l.args.question as string }));
        r.sort((a, b) => (a.id < b.id ? 1 : -1));
        const top = r.slice(0, 6);
        const full: Row[] = await Promise.all(
          top.map(async (p) => {
            let status: Row["status"] = null;
            let totals: bigint[] | null = null;
            try {
              status = STATUS[Number(await read<number>("status", [p.id]))] ?? null;
              if (status === "Finalized") {
                const [, t] = await read<readonly [boolean, readonly bigint[], bigint]>("getResult", [p.id]);
                totals = [...t];
              }
            } catch {
              /* the slip still shows without a status */
            }
            return { ...p, status, totals };
          }),
        );
        if (live) setRows(full);
      })
      .catch(() => live && setDown(true));
    return () => {
      live = false;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    setRows(null);
    setAttempt((a) => a + 1);
  }, []);

  return (
    <section className="sec-land" aria-labelledby="h-live">
      <div className="container">
        <Reveal className="sec-head">
          <h2 id="h-live">Live from the chain</h2>
          <p>These polls are read straight from the Hanko contract on QoreChain testnet.</p>
        </Reveal>
        <div aria-live="polite">
          {down && (
            <>
              <RpcDown />
              <button className="btn" onClick={retry}>
                Try again
              </button>
            </>
          )}
          {!HANKO_ADDRESS && <p className="live-msg">Polls will appear here once Hanko is deployed.</p>}
          {HANKO_ADDRESS && !down && rows === null && (
            <>
              <p className="live-status">Reading polls from QoreChain…</p>
              <ul className="slip-list" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <li key={i} className="slip skel" />
                ))}
              </ul>
            </>
          )}
          {rows && rows.length === 0 && (
            <p className="live-msg">
              No polls yet. <Link to="/new">Start the first one.</Link>
            </p>
          )}
        </div>
        {rows && rows.length > 0 && (
          <Reveal as="ul" stagger className="slip-list">
            {rows.map((r) => (
              <li key={r.id.toString()}>
                <PollSlip r={r} />
              </li>
            ))}
          </Reveal>
        )}
      </div>
    </section>
  );
}

function PollSlip({ r }: { r: Row }) {
  const total = r.totals ? r.totals.reduce((a, b) => a + b, 0n) : 0n;
  const max = r.totals ? r.totals.reduce((a, b) => (b > a ? b : a), 0n) : 0n;
  return (
    <Link to={`/p/${r.id}`} className="slip">
      <span className="no">No. {r.id.toString()}</span>
      <span className="q">{r.question}</span>
      <span>{r.status ? <StatusSeal status={r.status} /> : null}</span>
      {r.totals && total > 0n && (
        <span className="tot num">
          <span className="tbar" role="img" aria-label={`Totals ${r.totals.map(String).join(", ")}`}>
            {r.totals.map((t, i) => (
              <i key={i} className={t === max ? "win" : ""} style={{ flex: Number(t) }} />
            ))}
          </span>
          <span>Totals {r.totals.map(String).join(" / ")}</span>
        </span>
      )}
    </Link>
  );
}

// ------------------------------------------------------------------ proof register

const proofs: { what: string; note: string; tx: string; cosmos: string; refused?: string }[] = [
  {
    what: "A whole poll run from browsers with real QoreX accounts",
    note: "Poll #2 finalized with totals 0, 2, 0",
    tx: "0x28522edeec4168e7b7ff7754db377becf6b2c51c66ea3889d8048c7a8790032e",
    cosmos: "11D5729EE29DA3D98F32DB80E8CF23DE798645325E082BA511FDD9070AF0B39B",
  },
  {
    what: "Ballot signed with the wrong ML-DSA key",
    note: "The chain checked the signature and refused it",
    tx: "0xc54aef8528ed9f2187aebd61a0a64d4e25d7ffdf10fba02fd57e4f209bb2cd14",
    cosmos: "8BB7DD26BC4F9A86018EF2497DD7A526534D33B5FA569AA5D1E5C49402CC3AA6",
    refused: "BadPqcSignature",
  },
  {
    what: "Old ballot replayed after a re-vote",
    note: "A replaced ballot cannot come back",
    tx: "0xc6d0da1518b77d8c69982753a924e3a8fbf82602766b1d3ac73bcfc81074f619",
    cosmos: "CA633E1F3137F7851FB0F0E7947F4C95BA9FABE736219EDE84548658A1E8A5BF",
    refused: "BadPqcSignature",
  },
  {
    what: "Voter who is not on the list",
    note: "A validly signed ballot from an account that is not allowed",
    tx: "0x6e82fbb13e79bbfcef080e4d38b21c77212443430c25ab6fbb1c6f830b014145",
    cosmos: "D9523015F64450411CFE47BF4CF1A33A1A26F0D11871DFF889684D99ADB5F378",
    refused: "NotEligible",
  },
  {
    what: "Totals posted before the poll closed",
    note: "Counting cannot start early",
    tx: "0x2dc62de427fd7828f59253f0e073bb4ec4641b920f8efa6073a353e67c7d0822",
    cosmos: "4592B2E3415EB5C0AB96A3DC59F373C460D80404AF94D1C324E8C5D47E74A0CA",
    refused: "PollNotClosed",
  },
];

function ProofRegister() {
  const [ref, shown] = useReveal<HTMLTableElement>();
  return (
    <section className="sec-land" aria-labelledby="h-proof">
      <div className="container">
        <Reveal className="sec-head">
          <h2 id="h-proof">Don't take our word for it</h2>
          <p>Every row is a real transaction on QoreChain testnet. The refusals were mined and reverted: their EVM receipt has status 0 (<span className="mono">eth_getTransactionReceipt</span>). The explorer opens on Mainnet, so switch it to Testnet; it labels the outer Cosmos transaction "success" even when the EVM call inside reverted.</p>
        </Reveal>
        <table className={"register rv" + (shown ? " in" : "")} ref={ref}>
          <thead>
            <tr>
              <th scope="col">What happened</th>
              <th scope="col">Transaction</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            {proofs.map((p) => (
              <tr key={p.tx}>
                <td className="what">
                  {p.what}
                  <small>{p.note}</small>
                </td>
                <td>
                  <a className="tx" href={`${EXPLORER}/tx/${p.cosmos}?network=testnet`} target="_blank" rel="noreferrer" aria-label={`Open transaction ${p.tx.slice(0, 10)} in the explorer`}>
                    {p.tx.slice(0, 10)}…
                  </a>
                </td>
                <td className="st">
                  {p.refused ? (
                    <span className="seal-tag refused" title={p.refused}>
                      Refused
                    </span>
                  ) : (
                    <span className="seal-tag final">Finalized</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="register-foot">
          <span>75 contract tests · 10 web tests · CI</span>
          <a href={REPO} target="_blank" rel="noreferrer">
            Read the code and the test runs on GitHub
          </a>
        </p>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ limits

const LIMITS: [string, string][] = [
  ["Two colluding keyholders can read every vote", "They can also agree on a false breakdown of the totals."],
  ["Counters see who cast which ballot", "The vote is hidden from everyone else, not from the keyholders who count."],
  ["Turnout is public", "Who voted and when is on chain. What they chose is not."],
  ["Not receipt-free", "A voter can prove how they voted by revealing their ballot secrets."],
  ["Testnet only", "Mainnet needs QoreChain's post-quantum checks activated by governance."],
  ["The relay is a dependency", "It can delay or refuse an action, never change one. Anyone can submit the same signed action to the contract directly."],
];

function Limits() {
  return (
    <section className="sec-land" aria-labelledby="h-limits">
      <div className="container">
        <Reveal className="sec-head">
          <h2 id="h-limits">What Hanko does not hide</h2>
          <p>A secret ballot is only worth trusting if it says where it stops.</p>
        </Reveal>
        <Reveal as="ul" stagger className="limits">
          {LIMITS.map(([t, b]) => (
            <li key={t}>
              <b>{t}</b>
              {b}
            </li>
          ))}
        </Reveal>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ colophon

function Colophon() {
  return (
    <footer className="colophon">
      <div className="container colophon-grid">
        <div className="kanji" lang="ja" aria-hidden="true">
          判子
        </div>
        <div>
          <p className="def">Hanko: a Japanese personal seal.</p>
          <ul>
            <li>
              <a href={REPO} target="_blank" rel="noreferrer">
                GitHub
              </a>
            </li>
            <li>
              <a href={`${EXPLORER}/address/${CONTRACT}?network=testnet`} target="_blank" rel="noreferrer">
                Contract <span className="mono">0x0527…af78</span>
              </a>
            </li>
            <li>
              <a href={`${REPO}/blob/main/THREAT_MODEL.md`} target="_blank" rel="noreferrer">
                Threat model
              </a>
            </li>
            <li>Built for QoreChain Build Before Q-Day</li>
          </ul>
        </div>
      </div>
    </footer>
  );
}
