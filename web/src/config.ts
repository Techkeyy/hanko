import type { Address } from "viem";

const raw = (import.meta.env.VITE_HANKO_ADDRESS ?? "").trim();
export const HANKO_ADDRESS: Address | null = /^0x[0-9a-fA-F]{40}$/.test(raw) ? (raw as Address) : null;
export const DEPLOY_BLOCK: bigint = (() => {
  try {
    return BigInt((import.meta.env.VITE_HANKO_DEPLOY_BLOCK ?? "0").trim() || "0");
  } catch {
    return 0n;
  }
})();
export const CHAIN_ID = 9800;
