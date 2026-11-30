import { useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { getActor, type Actor } from "./qorex";

/** The native QoreX identity (qor1 + derived 0x), once a wallet is connected. */
export function useActor(): { actor: Actor | null; error: string | null; connected: boolean } {
  const { address, isConnected } = useAccount();
  const [actor, setActor] = useState<Actor | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (!isConnected) {
      setActor(null);
      return;
    }
    getActor()
      .then((a) => live && (setActor(a), setError(null)))
      .catch((e) => live && setError(String((e as Error).message ?? e)));
    return () => {
      live = false;
    };
  }, [isConnected, address]);
  return { actor, error, connected: isConnected };
}
