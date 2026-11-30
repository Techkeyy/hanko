import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAccount } from "wagmi";
import { HANKO_ADDRESS } from "../config";
import type { Phase } from "../lib/submit";

export function Stamp({ size = 40, press = false }: { size?: number; press?: boolean }) {
  return (
    <svg className={"stamp-mark" + (press ? " press" : "")} width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="Hanko seal">
      <rect x="4" y="4" width="56" height="56" rx="10" fill="#C8381E" />
      <rect x="9" y="9" width="46" height="46" rx="6" fill="none" stroke="#F6F0E4" strokeWidth="1.5" opacity=".7" />
      <text x="32" y="46" textAnchor="middle" fontFamily="'Noto Serif JP','Yu Mincho',serif" fontWeight="700" fontSize="36" fill="#F6F0E4">
        判
      </text>
    </svg>
  );
}

export function Header() {
  return (
    <header className="top">
      <Link to="/" className="brand">
        <Stamp size={34} />
        <span>Hanko</span>
      </Link>
      <nav className="links">
        <Link to="/keys" className="hide-s">
          Keyholder
        </Link>
        <ConnectButton.Custom>
          {({ account, openConnectModal, openAccountModal, mounted }) => (
            <button className="btn small" onClick={account ? openAccountModal : openConnectModal} disabled={!mounted}>
              {account ? account.displayName : "Connect QoreX"}
            </button>
          )}
        </ConnectButton.Custom>
      </nav>
    </header>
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

/** Connect gate: shows the child only when a wallet is connected. */
export function NeedWallet({ children }: { children: (account: `0x${string}`) => ReactNode }) {
  const { address } = useAccount();
  if (!address) {
    return (
      <div className="note">
        Connect QoreX to continue.{" "}
        <ConnectButton.Custom>
          {({ openConnectModal }) => (
            <button className="btn small primary" onClick={openConnectModal}>
              Connect QoreX
            </button>
          )}
        </ConnectButton.Custom>
      </div>
    );
  }
  return <>{children(address)}</>;
}

const LABEL: Record<Phase, string> = {
  idle: "",
  signing: "QoreX will open to sign. Approve the signature there.",
  wallet: "Waiting for QoreX to send the transaction. Approve it there.",
  confirming: "Submitted. Waiting for the chain to confirm.",
  done: "Confirmed.",
  failed: "Failed. Nothing changed.",
};

export function TxFlow({ phase, error, onRetry }: { phase: Phase; error: string | null; onRetry?: () => void }) {
  if (phase === "idle") return null;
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
