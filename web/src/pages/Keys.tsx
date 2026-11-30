import { generateSealKeys, toHex, type SealKeyPair } from "@qorechain/qoreseal";
import { useCallback, useEffect, useState } from "react";
import type { Address } from "viem";
import { SealRound } from "../components/Seal";
import { Details, NeedWallet, RelayNote, RpcDown, TxFlow } from "../components/ui";
import { HANKO_ADDRESS } from "../config";
import { isRpcDown, read } from "../lib/chain";
import { downloadJson, forgetKey, keysFromBackup, loadKey, makeBackup, saveKey } from "../lib/keystore";
import { signDigest } from "../lib/qorex";
import { submit } from "../lib/submit";
import { useAction } from "../lib/useAction";
import { friendly } from "../lib/util";

export default function Keys() {
  return <NeedWallet>{(account) => <KeysFor account={account} />}</NeedWallet>;
}

function KeysFor({ account }: { account: Address }) {
  const contract = HANKO_ADDRESS ?? "undeployed";
  const [local, setLocal] = useState<SealKeyPair | null>(() => loadKey(contract, account));
  const [chainKey, setChainKey] = useState<string | null>(null); // hex or "0x"
  const [down, setDown] = useState(false);
  const [backedUp, setBackedUp] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const act = useAction();

  const refresh = useCallback(async () => {
    if (!HANKO_ADDRESS) return;
    try {
      setChainKey((await read<string>("kemKeyOf", [account])).toLowerCase());
      setDown(false);
    } catch (e) {
      if (isRpcDown(e)) setDown(true);
    }
  }, [account]);

  useEffect(() => {
    setLocal(loadKey(contract, account));
    setBackedUp(false);
    void refresh();
  }, [account, contract, refresh]);

  const registered = !!chainKey && chainKey !== "0x";
  const matches = !!local && registered && chainKey === "0x" + toHex(local.mlkemPublicKey).replace(/^0x/, "").toLowerCase();

  const generate = () => {
    const keys = generateSealKeys();
    saveKey(contract, account, keys);
    setLocal(keys);
    setBackedUp(false);
    setMsg(null);
  };
  const backup = () => {
    if (!local) return;
    downloadJson(`hanko-key-${account.slice(2, 8)}.json`, makeBackup(contract, account, local));
    setBackedUp(true);
  };
  const restore = async (f: File | undefined) => {
    if (!f) return;
    try {
      const keys = keysFromBackup(JSON.parse(await f.text()));
      saveKey(contract, account, keys);
      setLocal(keys);
      setBackedUp(true);
      setMsg("Key restored.");
    } catch (e) {
      setMsg(friendly(e));
    }
  };
  const forget = () => {
    if (!window.confirm("Delete your secret key from this browser? Without a backup you will not be able to count polls you are a keyholder for.")) return;
    forgetKey(contract, account);
    setLocal(null);
    setMsg("Your key was deleted from this browser.");
  };

  const register = () =>
    act.run(async (set) => {
      if (!local) throw new Error("No key");
      const pk = ("0x" + toHex(local.mlkemPublicKey)) as `0x${string}`;
      const digest = await read<string>("kemKeyDigest", [account, pk]);
      const sig = await signDigest(account, digest);
      await submit({ functionName: "registerKemKey", args: [account, pk, sig], account }, set);
      await refresh();
    });

  const showRite = !!HANKO_ADDRESS && !matches;
  const s1 = !!local ? "done" : "active";
  const s2 = !local ? "locked" : backedUp ? "done" : "active";
  const s3 = !local || !backedUp ? "locked" : "active";

  return (
    <>
      <p className="kicker">The keyholder rite</p>
      <h1>Become a keyholder</h1>
      <p className="muted" style={{ fontSize: "1.125rem", maxWidth: "38em" }}>
        Keyholders count the votes. You make a private key in this browser and publish only its public half. Two of three keyholders must agree on the
        count.
      </p>
      {down && <RpcDown />}

      <div className="panel" aria-live="polite">
        <h3>Your status</h3>
        {!HANKO_ADDRESS ? (
          <p className="muted">Not available until Hanko is deployed.</p>
        ) : chainKey === null && !down ? (
          <p className="muted">Checking the chain…</p>
        ) : (
          <>
            <p className="status-line">
              <SealDot on={registered} />
              <span>
                On chain: {registered ? <span className="chk">Registered ✓</span> : <span className="muted">Not registered</span>}
              </span>
            </p>
            <p className="status-line">
              <SealDot on={!!local} />
              <span>
                In this browser: {local ? <span className="chk">Key present ✓</span> : <span className="muted">No key</span>}
                {registered && local && !matches && <span className="bad"> (differs from the registered key)</span>}
              </span>
            </p>
            {matches && (
              <div className="note ok" style={{ display: "flex", gap: 16, alignItems: "center" }}>
                <SealRound size={56} />
                <span>
                  You are ready. Share your address with poll creators: <span className="mono">{account}</span>
                </span>
              </div>
            )}
          </>
        )}
      </div>

      {showRite && (
        <div className="panel">
          <ol className="rite">
            <li className={"rite-step " + s1}>
              <span className="rn" aria-hidden="true">{s1 === "done" ? "✓" : "1"}</span>
              <div>
                <h3>Step 1. Make your key</h3>
                {!local ? (
                  <>
                    <p className="muted">Created here, never sent anywhere. You will be asked to save a backup file.</p>
                    <button className="btn primary" onClick={generate}>
                      Generate my key
                    </button>
                  </>
                ) : (
                  <p className="chk">Key made in this browser ✓</p>
                )}
              </div>
            </li>
            <li className={"rite-step " + s2}>
              <span className="rn" aria-hidden="true">{s2 === "done" ? "✓" : "2"}</span>
              <div>
                <h3>Step 2. Save a backup</h3>
                <p className="muted">If you lose this browser's data you lose the key. Save the file somewhere private. It is your secret.</p>
                {local && (
                  <button className="btn" onClick={backup}>
                    {backedUp ? "Download again" : "Download backup"}
                  </button>
                )}
              </div>
            </li>
            <li className={"rite-step " + s3}>
              <span className="rn" aria-hidden="true">3</span>
              <div>
                <h3>Step 3. Register it</h3>
                <p className="muted">QoreX will ask you to sign once, then send one transaction.</p>
                <RelayNote />
                {local && (
                  <>
                    <button className="btn primary" disabled={!backedUp || act.busy} onClick={register}>
                      Register my key
                    </button>
                    {!backedUp && <p className="small muted" style={{ marginTop: 10 }}>Download the backup first to unlock this.</p>}
                    <TxFlow phase={act.phase} error={act.error} relayDown={act.relayDown} onRetry={register} />
                  </>
                )}
              </div>
            </li>
          </ol>
        </div>
      )}

      <div className="panel flat">
        <div className="row">
          <label className="btn small">
            Restore from backup
            <input type="file" accept="application/json,.json" style={{ display: "none" }} onChange={(e) => void restore(e.target.files?.[0])} />
          </label>
          {local && (
            <button className="btn small" onClick={forget}>
              Forget my key
            </button>
          )}
        </div>
        {msg && <p className="small" role="status">{msg}</p>}
      </div>

      <Details>
        <p>
          ML-KEM-1024 (post-quantum) keypair, generated in this browser. Your secret seed is stored in localStorage under hanko:kem:contract:account and in the
          backup file. The public key (1568 bytes) is registered in the Hanko contract, bound to your account by an ML-DSA-87 signature from QoreX.
        </p>
      </Details>
    </>
  );
}

/** A small seal mark: filled vermilion when the thing is done, a dashed ring when not. */
function SealDot({ on }: { on: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
      {on ? (
        <>
          <circle cx="11" cy="11" r="10" style={{ fill: "var(--seal-btn)" }} />
          <path d="M6.5 11.5 l3 3 l6 -7" fill="none" stroke="#fff8ea" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <circle cx="11" cy="11" r="9" fill="none" stroke="#8d8472" strokeWidth="1.5" strokeDasharray="3 3" />
      )}
    </svg>
  );
}
