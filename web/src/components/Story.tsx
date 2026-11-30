import { useEffect, useRef, useState } from "react";

const STEPS = [
  { kan: "1", title: "Seal", body: "Your browser locks the vote with a fresh key, splits that key in three and seals each piece to one keyholder.", cap: "Seal", proof: "" },
  { kan: "2", title: "Sign", body: "QoreX signs the sealed ballot with your ML-DSA-87 key. The chain checks the signature with pqcVerify before it accepts anything, so nobody can vote in your name.", cap: "Sign", proof: "" },
  { kan: "3", title: "Close and share", body: "When voting closes, each of the three keyholders opens their own piece and re-seals it for the other two. Nothing is published.", cap: "Close and share", proof: "" },
  { kan: "4", title: "Count", body: "Any two pieces rebuild the key. The ballots open for the keyholders only. They count, and each one signs their totals.", cap: "Count", proof: "" },
  { kan: "5", title: "Final", body: "Two matching counts end the poll. The chain checks that counted plus spoiled equals voters, then publishes the totals and nothing else.", cap: "Final", proof: "Poll #2: 2 voters, 2 counted" },
];

function Mini({ x, y, r }: { x: number; y: number; r: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r={r} className="sv-seal" />
      <circle cx={x} cy={y} r={r - 5} fill="none" stroke="#fff8ea" strokeWidth="1.5" opacity=".6" />
      <text x={x} y={y + r * 0.36} className="sv-jp" style={{ fontSize: r * 1.05 }}>
        判
      </text>
    </g>
  );
}

function Visual({ step }: { step: number }) {
  return (
    <svg className="sv" data-step={step} viewBox="0 0 440 360" role="img" aria-label={`Diagram for step ${step} of 5: ${STEPS[step - 1].title}`} preserveAspectRatio="xMidYMid meet">
      {/* paper ballot with lock: steps 1 and 2 */}
      <g className="e s1 s2">
        <rect x="30" y="40" width="150" height="200" rx="3" className="sv-paper" />
        <line x1="50" y1="72" x2="160" y2="72" className="sv-line" />
        <line x1="50" y1="92" x2="128" y2="92" className="sv-line" />
        <rect x="50" y="122" width="22" height="22" rx="2" fill="none" stroke="#1d1a17" strokeWidth="2.5" />
        <path d="M54 133 l6 7 l10 -14" fill="none" stroke="#b02d17" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
        <text x="82" y="140" className="sv-txt" style={{ fill: "#1d1a17" }}>
          Option B
        </text>
        <path d="M93 198 v-10 a12 12 0 0 1 24 0 v10" fill="none" stroke="#d2412a" strokeWidth="6" />
        <rect x="85" y="196" width="40" height="32" rx="4" className="sv-seal" />
        <circle cx="105" cy="210" r="4" fill="#1d1a17" />
      </g>

      {/* step 1: fresh key, three pieces, three keyholders */}
      <g className="e s1">
        <circle cx="300" cy="64" r="16" fill="none" stroke="#f3ead8" strokeWidth="4" />
        <line x1="316" y1="64" x2="392" y2="64" stroke="#f3ead8" strokeWidth="4" strokeLinecap="round" />
        <line x1="370" y1="64" x2="370" y2="80" stroke="#f3ead8" strokeWidth="4" strokeLinecap="round" />
        <line x1="384" y1="64" x2="384" y2="76" stroke="#f3ead8" strokeWidth="4" strokeLinecap="round" />
        <path d="M284 76 C 230 110 200 170 130 196" className="sv-stroke" strokeDasharray="5 7" />
        <text x="236" y="36" className="sv-txt dimt">
          fresh key
        </text>
        <path d="M345 84 L270 156 M345 84 L330 156 M345 84 L390 156" className="sv-stroke" />
        {[270, 330, 390].map((x, i) => (
          <g key={x}>
            <circle cx={x} cy="166" r="9" fill="#ec6a50" />
            <line x1={x} y1="176" x2={x} y2="244" className="sv-stroke" strokeDasharray="4 6" />
            <Mini x={x} y={270} r={22} />
            <text x={x} y="320" textAnchor="middle" className="sv-txt dimt">
              {i + 1}
            </text>
          </g>
        ))}
      </g>

      {/* step 2: signature and chain check */}
      <g className="e s2">
        <Mini x={168} y={232} r={26} />
        <text x="30" y="282" className="sv-txt dimt">
          ML-DSA-87 signature
        </text>
        <path d="M188 140 L246 140 M238 132 l10 8 l-10 8" fill="none" stroke="#c9bea8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="256" y="70" width="164" height="140" rx="4" className="sv-stroke" />
        <text x="274" y="106" className="sv-txt">
          QoreChain
        </text>
        <text x="274" y="136" className="sv-txt dimt">
          pqcVerify
        </text>
        <path d="M282 176 l16 16 l34 -38" fill="none" stroke="#7fae86" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      </g>

      {/* step 3: three keyholders pass pieces */}
      <g className="e s3">
        <path d="M220 106 L122 230 M220 106 L318 230 M136 262 L304 262" className="sv-flow" />
        <Mini x={220} y={72} r={34} />
        <Mini x={100} y={262} r={34} />
        <Mini x={340} y={262} r={34} />
        <text x="268" y="80" className="sv-txt dimt">
          1
        </text>
        <text x="40" y="270" textAnchor="middle" className="sv-txt dimt">
          2
        </text>
        <text x="400" y="270" textAnchor="middle" className="sv-txt dimt">
          3
        </text>
        <text x="220" y="212" textAnchor="middle" className="sv-txt dimt">
          pieces travel
        </text>
      </g>

      {/* step 4: two pieces meet, the ballot opens */}
      <g className="e s4">
        <rect x="150" y="16" width="140" height="120" rx="3" className="sv-paper" />
        <line x1="170" y1="44" x2="270" y2="44" className="sv-line" />
        <line x1="170" y1="64" x2="236" y2="64" className="sv-line" />
        <text x="170" y="108" className="sv-txt" style={{ fill: "#1d1a17" }}>
          Option B
        </text>
        <circle cx="190" cy="186" r="16" fill="none" stroke="#f3ead8" strokeWidth="4" />
        <line x1="206" y1="186" x2="262" y2="186" stroke="#f3ead8" strokeWidth="4" strokeLinecap="round" />
        <line x1="246" y1="186" x2="246" y2="200" stroke="#f3ead8" strokeWidth="4" strokeLinecap="round" />
        <path d="M150 258 L188 206 M290 258 L248 206" className="sv-flow" />
        <Mini x={150} y={292} r={30} />
        <Mini x={290} y={292} r={30} />
        <text x="220" y="302" textAnchor="middle" className="sv-txt" style={{ fontSize: 28 }}>
          +
        </text>
      </g>

      {/* step 5: totals and the check */}
      <g className="e s5">
        {[
          ["Option 1", 0],
          ["Option 2", 2],
          ["Option 3", 0],
        ].map(([label, n], i) => (
          <g key={label as string}>
            <text x="20" y={64 + i * 56} className="sv-txt">
              {label}
            </text>
            <rect x="120" y={46 + i * 56} width={n === 2 ? 260 : 4} height="24" rx="2" className={"sv-bar" + (n === 2 ? " win" : "")} />
            <text x="396" y={64 + i * 56} className="sv-txt">
              {String(n)}
            </text>
          </g>
        ))}
        <line x1="20" y1="214" x2="420" y2="214" stroke="#4a4238" strokeWidth="1.5" />
        <text x="20" y="250" className="sv-txt">
          2 counted + 0 spoiled = 2 voters
        </text>
        <path d="M20 280 l10 10 l22 -26" fill="none" stroke="#7fae86" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        <text x="64" y="288" className="sv-txt dimt">
          the chain checked
        </text>
        <Mini x={364} y={310} r={36} />
      </g>
    </svg>
  );
}

export default function Story() {
  const [active, setActive] = useState(1);
  const refs = useRef<(HTMLElement | null)[]>([]);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.i));
        }
      },
      { rootMargin: "-45% 0px -45% 0px" },
    );
    refs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);

  const cur = STEPS[active - 1];
  return (
    <div className="story">
      <div className="story-vis">
        <Visual step={active} />
        <div className="sv-cap" aria-live="polite">
          <b>Step {active} of 5</b>: {cur.cap}
          {cur.proof ? ` (${cur.proof})` : ""}
        </div>
      </div>
      <div className="story-steps">
        {STEPS.map((s, i) => (
          <article
            key={s.title}
            className={"story-step" + (active === i + 1 ? " on" : "")}
            data-i={i + 1}
            ref={(el) => {
              refs.current[i] = el;
            }}
          >
            <div className="kan" aria-hidden="true">
              {s.kan}
            </div>
            <h3>{s.title}</h3>
            <p>{s.body}</p>
            {s.proof && <p className="proof">{s.proof}. Totals 0, 2, 0.</p>}
          </article>
        ))}
      </div>
    </div>
  );
}
