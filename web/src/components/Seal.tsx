/** Round vermilion seal with the 判 character. `crackable` adds a fracture that shows inside a .broken parent (the classical ballot in the scrubber). */
export function SealRound({ size = 72, crackable = false, label, title }: { size?: number; crackable?: boolean; label?: string; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <g className="seal-body">
        <circle cx="50" cy="50" r="47" style={{ fill: "var(--seal)" }} />
        <circle cx="50" cy="50" r="40" fill="none" stroke="#fff8ea" strokeWidth="1.6" opacity=".65" />
        <text x="50" y={label ? 55 : 66} textAnchor="middle" fontFamily="'Noto Serif JP','Yu Mincho',serif" fontWeight="700" fontSize={label ? 38 : 50} fill="#fff8ea">
          判
        </text>
        {label && (
          <text x="50" y="82" textAnchor="middle" fontFamily="'Fraunces',Georgia,serif" fontWeight="600" fontSize="17" fill="#fff8ea">
            {label}
          </text>
        )}
      </g>
      {crackable && (
        <g className="crack">
          <path d="M52 2 L43 28 L58 44 L44 62 L55 98" fill="none" stroke="#0f0d0b" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />
          <path d="M43 28 L26 34 M58 44 L78 40 M44 62 L28 72" fill="none" stroke="#0f0d0b" strokeWidth="2.5" strokeLinecap="round" />
        </g>
      )}
    </svg>
  );
}
