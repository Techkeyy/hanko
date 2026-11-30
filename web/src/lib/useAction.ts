import { useCallback, useState } from "react";
import type { Phase } from "./submit";
import { friendly } from "./util";

/** Explicit wallet boundary states: signing (QoreX opens) -> wallet (tx) -> confirming -> done / failed. */
export function useAction() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: (set: (p: Phase) => void) => Promise<T>): Promise<T | undefined> => {
    setError(null);
    setPhase("signing");
    try {
      const r = await fn(setPhase);
      setPhase("done");
      return r;
    } catch (e) {
      setError(friendly(e));
      setPhase("failed");
      return undefined;
    }
  }, []);
  const reset = useCallback(() => {
    setPhase("idle");
    setError(null);
  }, []);
  return { phase, error, run, reset, busy: phase === "signing" || phase === "wallet" || phase === "confirming" };
}
