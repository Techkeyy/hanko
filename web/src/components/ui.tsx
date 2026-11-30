import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useEffect, useState, type ReactNode } from "react";
import { useAccount } from "wagmi";
import { Link, NavLink } from "react-router-dom";
import { HANKO_ADDRESS } from "../config";
import { useActor } from "../lib/actor";
import { lastActor, sendMyselfNext, type Phase } from "../lib/submit";

export function Stamp({ size = 40, press = false }: { size?: number; press?: boolean }) {
  return (
    <svg className={"stamp-mark" + (press ? " stamp-in" : "")} width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="Hanko seal">
      <rect x="4" y="4" width="56" height="56" rx="6" fill="#D2412A" />
      <rect x="9" y="9" width="46" height="46" rx="3" fill="none" stroke="#FFF8EA" strokeWidth="1.5" opacity=".7" />
      <text x="32" y="46" textAnchor="middle" fontFamily="'Noto Serif JP','Yu Mincho',serif" fontWeight="700" fontSize="36" fill="#FFF8EA">
        判
      </text>
    </svg>
  );
}

export function Header() {
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    const on = () => setSolid(window.scrollY > 24);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return (
    <header className={"top" + (solid ? " solid" : "")}>
      <div className="top-in">
        <Link to="/" className="brand">
          <Stamp size={34} />
          <span>Hanko</span>
        </Link>
        <nav className="links" aria-label="Main">
          <NavLink to="/new" className="nav hide-xs">
            Vote
          </NavLink>
          <NavLink to="/keys" className="nav">
            Keyholder
          </NavLink>
          <ConnectButton.Custom>
            {({ account, openConnectModal, openAccountModal, mounted }) => (
              <button className="btn small" onClick={account ? openAccountModal : openConnectModal} disabled={!mounted}>
                {account ? account.displayName : "Connect QoreX"}
              </button>
            )}
          </ConnectButton.Custom>
        </nav>
      </div>
    </header>
  );
}

/** Which identity votes: the native QoreX account and its derived 0x address. */
export function Identity() {
  const { actor, error } = useActor();
  if (!actor && !error) return null;
  return (
    <Details title="Your identity">
      {actor ? (
        <p>
          You act as <span className="mono">{actor.evm}</span> (QoreX account <span className="mono">{actor.qor1}</span>). Votes and keys are tied to this
          identity, not to the wallet address shown in the connect button.
        </p>
      ) : (
        <p className="bad">{error}</p>
      )}
    </Details>
  );
}

export function RelayNote() {
  return (
    <p className="small muted">
      Hanko's relay submits your signed action and pays the gas. It can't change it: the chain checks your post-quantum signature.
    </p>
  );
}

export function NotDeployed() {
  if (HANKO_ADDRESS) return null;
  return (
    <div className="note">
      <b>Not deployed yet.</b> Hanko has no contract address configured, so there is nothing to read or write. You can look around; actions turn on once
      the contract is live.
    </div>
  );
}

export function Details({ children, title = "Details" }: { children: ReactNode; title?: string }) {
  return (
    <details className="d">
      <summary>{title}</summary>
      {children}
    </details>
  );
}

export function RpcDown() {
  return (
    <div className="note err" role="alert">
      <b>Can't reach QoreChain.</b> This is a connection problem, not an empty result. Check your connection and reload.
    </div>
  );
}

/** Connect gate: children get the ACTOR (native QoreX account as 0x), not the wagmi EVM account. */
export function NeedWallet({ children }: { children: (actor: `0x${string}`) => ReactNode }) {
  const { actor, error, connected } = useActor();
  if (!connected) {
    return (
      <div className="gate">
        <Stamp size={44} />
        <div>
          <div className="gate-main">
            <b>Connect QoreX to continue.</b>
            <ConnectButton.Custom>
              {({ openConnectModal }) => (
                <button className="btn small primary" onClick={openConnectModal}>
                  Connect QoreX
                </button>
              )}
            </ConnectButton.Custom>
          </div>
          <div className="small muted" style={{ marginTop: 10 }}>
            Needs the <a href="https://docs.qorechain.io/qorex/browser-extension" target="_blank" rel="noreferrer">QoreX wallet extension</a> on testnet. {typeof window !== "undefined" && window.location.pathname !== "/p/2" && <>No wallet? See a finished poll: <Link to="/p/2">poll #2</Link>.</>}
          </div>
        </div>
      </div>
    );
  }
  if (error) return <div className="note err">{error}</div>;
  if (!actor) return <p className="muted">Reading your QoreX account…</p>;
  return <>{children(actor.evm)}</>;
}

const LABEL: Record<Phase, string> = {
  idle: "",
  signing: "QoreX will open to sign. Approve the signature there.",
  wallet: "Waiting for QoreX to send the transaction. Approve it there.",
  confirming: "Submitted. Waiting for the chain to confirm.",
  done: "Confirmed.",
  failed: "Failed. Nothing changed.",
};

export function TxFlow({ phase, error, onRetry, relayDown }: { phase: Phase; error: string | null; onRetry?: () => void; relayDown?: boolean }) {
  const { address } = useAccount();
  if (phase === "idle") return null;
  const canSelf = !!relayDown && !!address && !!lastActor && address.toLowerCase() === lastActor.toLowerCase();
  const steps: Phase[] = ["signing", "wallet", "confirming", "done"];
  const idx = steps.indexOf(phase);
  return (
    <div aria-live="polite">
      <div className="flow">
        {steps.slice(0, 3).map((s, i) => (
          <span key={s} className={"dot " + (phase === "failed" ? "" : idx > i || phase === "done" ? "done" : idx === i ? "live" : "")} />
        ))}
        <span>{LABEL[phase]}</span>
      </div>
      {phase === "failed" && (
        <div className="note err" role="alert">
          {error} <b>Nothing changed.</b>{" "}
          {onRetry && (
            <button className="btn small" onClick={onRetry}>
              Try again
            </button>
          )}{" "}
          {canSelf && onRetry && (
            <button className="btn small" onClick={() => { sendMyselfNext(); onRetry(); }}>
              Send it myself
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function useToggle(initial = false) {
  const [v, set] = useState(initial);
  return [v, () => set((x) => !x), set] as const;
}

export function AppFooter() {
  return (
    <footer className="app-foot">
      Hanko is a testnet project on QoreChain. <Link to="/">Home</Link> · <a href="https://github.com/Techkeyy/hanko" target="_blank" rel="noreferrer">GitHub</a> ·{" "}
      <a href="https://github.com/Techkeyy/hanko/blob/main/THREAT_MODEL.md" target="_blank" rel="noreferrer">Threat model</a>
    </footer>
  );
}
