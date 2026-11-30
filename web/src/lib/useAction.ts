import { useCallback, useState } from "react";
import { RelayUnreachable, type Phase } from "./submit";
import { friendly } from "./util";

/** Explicit wallet boundary states: signing (QoreX opens) -> wallet (relay/tx) -> confirming -> done / failed. */
export function useAction() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [relayDown, setRelayDown] = useState(false);
  const run = useCallback(async <T,>(fn: (set: (p: Phase) => void) => Promise<T>): Promise<T | undefined> => {
    setError(null);
    setRelayDown(false);
    setPhase("signing");
    try {
      const r = await fn(setPhase);
      setPhase("done");
      return r;
    } catch (e) {
      setRelayDown(e instanceof RelayUnreachable);
      setError(friendly(e));
      setPhase("failed");
      return undefined;
    }
  }, []);
  const reset = useCallback(() => {
    setPhase("idle");
    setError(null);
    setRelayDown(false);
  }, []);
  return { phase, error, relayDown, run, reset, busy: phase === "signing" || phase === "wallet" || phase === "confirming" };
}
