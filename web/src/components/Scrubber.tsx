import { useEffect, useRef, useState } from "react";
import { prefersReduced } from "./motion";
import { SealRound } from "./Seal";

const QDAY = 2033;
const START = 2026;
const END = 2036;
const HEX = "c4a91e07f3b2d85a6e0c19b74fa3d2e8506b"; // 36 chars, shown on both slips
const ROWS = ["Vote: Option B".padEnd(18), "Voter 0x3ee8…7ae6".padEnd(18)];
const PLAIN = ROWS.join("");

/** The classical slip: the first k characters have dissolved from ciphertext into the plain vote. */
function Cipher({ k, front, year }: { k: number; front: boolean; year: number }) {
  const chars = [];
  for (let i = 0; i < 36; i++) {
    let c = HEX[i];
    let pl = false;
    if (i < k) {
      c = PLAIN[i] === " " ? " " : PLAIN[i];
      pl = true;
    } else if (front && i < k + 4) {
      c = HEX[(i * 7 + Math.floor(year * 6)) % 36];
    }
    chars.push(
      <span key={i} className={"ch" + (pl ? " pl" : "")}>
        {c}
      </span>,
    );
  }
  return (
    <div className="cipher" aria-hidden="true">
      <span className="ln">{chars.slice(0, 18)}</span>
      <span className="ln">{chars.slice(18)}</span>
    </div>
  );
}

export default function Scrubber() {
  const [year, setYear] = useState(START);
  const secRef = useRef<HTMLDivElement | null>(null);
  const stopped = useRef(false);
  const raf = useRef(0);

  // auto-advance once when scrolled into view; any user input stops it for good
  useEffect(() => {
    const el = secRef.current;
    if (!el || prefersReduced() || typeof IntersectionObserver === "undefined") return;
    let started = false;
    const io = new IntersectionObserver(
      (entries) => {
        if (started || !entries.some((e) => e.isIntersecting)) return;
        started = true;
        io.disconnect();
        const t0 = performance.now();
        const dur = 7000;
        const tick = (now: number) => {
          if (stopped.current) return;
          const p = Math.min(1, (now - t0) / dur);
          setYear(START + (END - START) * p);
          if (p < 1) raf.current = requestAnimationFrame(tick);
        };
        raf.current = requestAnimationFrame(tick);
      },
      { threshold: 0.5 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf.current);
    };
  }, []);

  const userInput = () => {
    stopped.current = true;
    cancelAnimationFrame(raf.current);
  };

  const f = Math.max(0, Math.min(1, (year - QDAY) / 2)); // 0 before Q-Day, 1 two years after
  const k = Math.floor(f * 36);
  const front = f > 0 && f < 1;
  const broken = f > 0;
  const shown = Math.floor(year + 0.001);
  const state = f === 0 ? "sealed" : f < 1 ? "opening" : "open";
  const qpct = ((QDAY - START) / (END - START)) * 100;

  const status =
    state === "sealed"
      ? `Both ballots are sealed. Nothing is readable yet.`
      : state === "opening"
        ? `Q-Day has passed. The classical ballot is being read. The Hanko ballot is still sealed.`
        : `The classical ballot is fully readable: the vote and the voter. The Hanko ballot is still sealed.`;

  return (
    <div className="scrub" ref={secRef}>
      <div className="slips">
        <div className={"slip-doc" + (broken ? " broken" : "")}>
          <div className="seal-corner">
            <SealRound size={56} crackable />
          </div>
          <h3>Classical sealed ballot</h3>
          <p className="sub">ECDH, like today's shielded voting</p>
          <Cipher k={k} front={front} year={year} />
          <div className="cap">
            {state === "sealed" ? "Sealed, for now" : state === "opening" ? "Opening" : "Readable"}
            <small>
              {state === "sealed"
                ? "Anyone can copy this ciphertext today."
                : state === "opening"
                  ? "A quantum computer is working through the copy."
                  : "The vote and the voter are exposed."}
            </small>
          </div>
        </div>
        <div className="slip-doc">
          <div className="seal-corner">
            <SealRound size={56} />
          </div>
          <h3>Hanko ballot</h3>
          <p className="sub">ML-KEM-1024</p>
          <Cipher k={0} front={false} year={year} />
          <div className="cap">
            Still sealed.
            <small>The same copy is useless: the key is split in three and locked with a lattice scheme.</small>
          </div>
        </div>
      </div>

      <div className="scrub-ctl">
        <div className="scrub-row">
          <div className="scrub-year" aria-hidden="true">
            {shown}
          </div>
          <div className="scrub-range">
            <span className="qday-flag" style={{ left: `calc(14px + (100% - 28px) * ${qpct / 100})` }}>
              Q-Day, about {QDAY}
            </span>
            <input
              type="range"
              min={START}
              max={END}
              step={0.5}
              value={year}
              aria-label="Year"
              aria-valuetext={`Year ${shown}`}
              onPointerDown={userInput}
              onKeyDown={userInput}
              onChange={(e) => {
                userInput();
                setYear(+e.target.value);
              }}
            />
            <div className="ticks" aria-hidden="true">
              {[2026, 2028, 2030, 2032, 2034, 2036].map((y) => (
                <span key={y}>{y}</span>
              ))}
            </div>
          </div>
        </div>
        <p className="scrub-status" role="status" aria-live="polite">
          {status}
        </p>
        <p className="scrub-note">Illustration. Q-Day's date is unknown; the risk is that ciphertext copied today can be read then.</p>
      </div>
    </div>
  );
}
