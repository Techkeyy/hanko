import { fromHex, sealKeysFromSeed, toHex, type SealKeyPair } from "@qorechain/qoreseal";

export interface KeyBackup {
  app: "hanko";
  version: 1;
  contract: string;
  account: string;
  seed: string; // hex, 32 bytes: the whole secret
  publicKey: string; // hex ML-KEM-1024 public key (integrity check)
  createdAt: string;
}

const k = (contract: string, account: string) => `hanko:kem:${contract.toLowerCase()}:${account.toLowerCase()}`;

export function keysFromBackup(b: KeyBackup): SealKeyPair {
  if (b?.app !== "hanko" || typeof b.seed !== "string") throw new Error("This is not a Hanko key backup.");
  const keys = sealKeysFromSeed(fromHex(b.seed));
  if (toHex(keys.mlkemPublicKey) !== b.publicKey) throw new Error("This backup file is damaged (key mismatch).");
  return keys;
}

export function makeBackup(contract: string, account: string, keys: SealKeyPair): KeyBackup {
  return {
    app: "hanko",
    version: 1,
    contract: contract.toLowerCase(),
    account: account.toLowerCase(),
    seed: toHex(keys.seed),
    publicKey: toHex(keys.mlkemPublicKey),
    createdAt: new Date().toISOString(),
  };
}

export function saveKey(contract: string, account: string, keys: SealKeyPair) {
  localStorage.setItem(k(contract, account), JSON.stringify(makeBackup(contract, account, keys)));
}

export function loadKey(contract: string, account: string): SealKeyPair | null {
  try {
    const raw = localStorage.getItem(k(contract, account));
    return raw ? keysFromBackup(JSON.parse(raw) as KeyBackup) : null;
  } catch {
    return null;
  }
}

export function forgetKey(contract: string, account: string) {
  try {
    localStorage.removeItem(k(contract, account));
  } catch {
    /* ignore */
  }
}

export function downloadJson(name: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
