# Hanko site redesign: creative brief (director)

## The product, in one breath
Hanko runs secret votes whose ballots stay sealed even after quantum computers break today's crypto ("harvest now, decrypt later"). A voter seals a ballot in the browser (ML-KEM-1024 + Shamir 2-of-3), signs with QoreX (ML-DSA-87), three keyholders count after close, the chain checks the totals. Visitors: hackathon judges (cold, 90 seconds), then DAO / committee organisers, voters, keyholders.

Three true words: **sealed, ceremonial, provable.**

## Concept: "The Sealing Room"
Japanese seal culture meets sumi ink. A hanko is a personal seal stamped in vermilion ink; a sealed letter is a promise that nobody reads it before its time. The site is a dark ink room (sumi black, warm, with paper grain) where cream paper documents (ballots, polls) sit on the desk and the only strong colour is **vermilion seal red**, used for the seal itself, the primary action and the moment something becomes sealed or final. Nothing else is coloured. No purple, no glow orbs, no glass, no gradient headings, no three identical feature cards.

Keep what the owner likes: the 判 logo mark, Fraunces (display) + Inter (UI) + Noto Serif JP (kanji), the vermilion. Mono only for hashes, addresses, ciphertext.

### Tokens (dark ink theme for the whole site)
- `--ink-0 #0f0d0b` page, `--ink-1 #171411` raised, `--ink-2 #221e1a` lines/panels
- `--paper #f3ead8` (documents, primary text on dark), `--paper-dim #c9bea8` secondary text (must keep >= 7:1 on ink-0 for body), `--paper-faint #8d8472` only for metadata >= 14px
- `--seal #d2412a` vermilion; `--seal-deep #9e2c1a`; `--ok #7fae86`, `--warn #d9a441` (semantic only)
- Subtle paper/grain noise via an inline SVG feTurbulence data-URI on body at low opacity. One texture, not layered effects.
- Radius small (4-6px) - paper is cut, not pill-shaped. Borders 1px `--ink-2`.

## Landing page `/` (a scroll story, not a template)
1. **Hero, split canvas.** Left: eyebrow `Post-quantum secret ballots · QoreChain testnet`, headline (Fraunces, large): **"Seal the vote. Keep it sealed past Q-Day."** One sentence: votes are sealed in your browser with post-quantum encryption; only the totals are ever published. Primary button (vermilion): **Run a sealed vote** -> `/new`. Secondary (text link with arrow): **See a vote that already finished** -> `/p/2`. Right: `/envelope.jpg` (woodcut sealed envelope, black lines on white, 735x592, keep native ratio, never crop). On the dark page render it with `filter: invert(1)` + `mix-blend-mode: screen` so its lines become cream on ink and the white disappears, slightly tilted. Over the wax seal, a vermilion 判 seal SVG that **stamps** on load: starts scaled 1.6 and transparent, drops to 1 with a short ink-press bounce, plus a soft vermilion bleed ring. Respect reduced motion (just show it). A gentle scroll parallax on the envelope (few px, transform only).
2. **"Harvest now, read later" - the interactive time scrubber (the signature moment).** A range slider labelled with years 2026 -> 2036. Two sealed ballots side by side as paper slips: **"Classical sealed ballot (ECDH, like today's shielded voting)"** and **"Hanko ballot (ML-KEM-1024)"**. Both show the same ciphertext hex. As the slider passes "Q-Day" (~2033, mark it), the classical slip's hex dissolves character by character into readable text: `Vote: Option B · Voter 0x3ee8…7ae6`, and its seal cracks. The Hanko slip stays hex, its vermilion seal intact, caption "Still sealed." Clearly label the block as an illustration (small caption: "Illustration. Q-Day's date is unknown; the risk is that ciphertext copied today can be read then."). Keyboard accessible slider, aria-live caption of state. Also auto-advance once when it scrolls into view (once, stops on user input; skip if reduced motion).
3. **"The life of one ballot" - sticky scroll story.** Left column sticky visual (SVG), right column five steps that each take ~70vh. IntersectionObserver sets the active step, the SVG morphs: (1) Seal: a paper ballot, a key, a lock - "Your browser locks the vote with a fresh key, splits that key in three and seals each piece to one keyholder." (2) Sign: the QoreX ML-DSA-87 signature stamp, chain checks with pqcVerify. (3) Close + share: three keyholder seals, pieces travel between them. (4) Count: two pieces meet, ballot opens for the counters only, they sign totals. (5) Final: two matching counts, chain checks `counted + spoiled = voters`, totals revealed. Use real numbers from poll #2 in the final step label ("Poll #2: 2 voters, 2 counted"). On mobile, visual becomes a small sticky strip on top or inline per step.
4. **Live from the chain.** Real polls from `fetchLogs("PollCreated")` + `read("getPoll"/"status")` (reuse current Home logic). Each poll as a paper slip row: number, question, status seal (Open / Counting / Finalized / Disputed / Could not count), for Finalized a tiny bar of totals. Loading = skeleton slips with a status line "Reading polls from QoreChain…"; empty = "No polls yet. Start the first one."; error = plain message + retry. No invented data.
5. **"Don't take our word for it" - the proof register.** A ledger table styled like a seal register: rows linking real explorer txs (from README / proofs): the browser-run poll finalized `0x28522ede…` ; 4 attacks refused on chain each with a small vermilion "Refused" seal: wrong ML-DSA key `0xc54aef85…`, stale ballot after re-vote `0xc6d0da15…`, voter not allowed `0x6e82fbb1…`, tally before close `0x2dc62de4…`. Get the full hashes from `../proofs/E2E.md` and `../proofs/BROWSER_UAT.md`. Explorer link format `https://explore.qore.network/tx/<hash>` . Plus "75 contract tests · 10 web tests · CI" linking GitHub `https://github.com/Techkeyy/hanko`.
6. **"What Hanko does not hide"** - honest limits as fine print in two columns (two colluding keyholders can read votes; counters see ballot-voter link; turnout public; not receipt-free; testnet only). Short. Builds trust.
7. **Colophon footer**: big 判子 kanji, "Hanko: a Japanese personal seal." Links: GitHub, contract `0x0527…af78` (explorer `https://explore.qore.network/address/0x0527b51e3af8eeb53d63edaba32f2064c512af78?network=testnet`), Threat model, Built for QoreChain Build Before Q-Day.

Header: sticky, thin, transparent over hero then ink-1 with hairline on scroll. Brand left (判 mark + Hanko). Right: `Vote` (`/new`), `Keyholder` (`/keys`), connect button. No hamburger needed (fits on mobile at small size; else wrap).

## App pages (same system, the product itself)
- **Poll `/p/:id`**: the poll is a cream paper **ballot sheet** on the ink desk (dark text on paper). Options as large selectable rows with a vermilion seal mark when chosen. Voting success = a 判 stamp animation on the sheet + "Sealed and counted as your latest vote." Finalized = result bars that draw in, plus a large vermilion "Final" seal stamped at the corner; "Was my ballot included?" result as a receipt strip. Keyholder steps (Share my part / Count and sign) as a numbered two-step strip with clear done states. Keep every existing state and message; restyle and re-layout only.
- **Keys `/keys`**: ceremony framing: "Become a keyholder". Steps as a vertical numbered rite (1 make key, 2 save backup, 3 register), status pills replaced by plain text + small seal icon. Success stamps.
- **New poll `/new`**: a form laid out as drafting a document on paper: question as a large serif input, options list, deadlines, keyholders with live check marks, voters. Primary "Seal and open the poll".
- Connect gate (`NeedWallet`): keep the QoreX hint and the poll #2 link.

## Motion system (small, meaningful)
- `useReveal` hook / `<Reveal>`: IntersectionObserver adds `.in` -> fade + 12px rise, staggered children (60ms). Threshold 0.15, once.
- Stamp keyframe (reused: hero, vote success, finalize, registered).
- Bars draw (scaleX from 0) when revealed.
- Hover: paper slips lift 2px with shadow; buttons press 1px.
- All of it off under `prefers-reduced-motion: reduce`.
No libraries needed (no framer-motion); CSS + small hooks.

## Hard rules
- Preserve ALL behaviour: routes, wagmi/QoreX logic, relay submit, crypto, forms, validation, every state message. Only presentation and layout change; you may restructure JSX but not logic. Do not touch `src/lib/*` except adding new UI helpers in new files.
- No em/en dashes in visible UI text. Body text >= 15px, nothing meaningful < 14px.
- Mobile 375px: no horizontal overflow, hero stacks (image below text, smaller), sticky story degrades gracefully.
- Keyboard focus visible (vermilion outline), labels on all inputs, aria-live on status changes.
- `pnpm` must use `--ignore-workspace`. Typecheck `./node_modules/.bin/tsc -b`, tests `./node_modules/.bin/vitest run`, build `./node_modules/.bin/vite build`. Run `node C:/Users/HomePC/Desktop/skill/design-skill/scripts/audit_ui_text.js .` (read it first) and fix failures.
- Do not commit, do not deploy.
