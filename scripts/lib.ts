// Shared helpers for the Hanko deploy tooling. Patterns copied from
// github.com/goat-dev8/lockstep probes/npm/{register-and-window,deploy}.mjs
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { StargateClient } from "@cosmjs/stargate";
import {
  createClient,
  deriveUnifiedAccount,
  derivePqcCanonical,
  EthNativeSigner,
  type UnifiedAccount,
} from "@qorechain/sdk";
import { createPublicClient, createWalletClient, defineChain, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const CHAIN_ID = "qorechain-diana";
export const EVM_CHAIN_ID = 9800;
export const REST = "https://api-testnet.qore.host";
export const RPC = "https://rpc-testnet.qore.host";
export const EVM_RPC = "https://evm-testnet.qore.host";
export const EXPLORER = "https://explore.qore.network";
export const PQC_PRECOMPILE = "0x0000000000000000000000000000000000000a02" as const;

export const ENV_PATH = fileURLToPath(new URL("./.env", import.meta.url));
export const ARTIFACT_PATH = fileURLToPath(new URL("../contracts/out/Hanko.sol/Hanko.json", import.meta.url));
export const DEPLOYMENT_PATH = fileURLToPath(new URL("../deployments/diana.json", import.meta.url));

export const hankoChain = defineChain({
  id: EVM_CHAIN_ID,
  name: CHAIN_ID,
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [EVM_RPC] } },
});

export const publicClient = createPublicClient({ chain: hankoChain, transport: http(EVM_RPC) });
export const sdk = createClient({ network: "testnet", endpoints: { rest: REST, rpc: RPC, evmRpc: EVM_RPC } });

export const big = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

export function readMnemonic(): string {
  if (!existsSync(ENV_PATH)) throw new Error("scripts/.env not found: run `pnpm keygen` first");
  const line = readFileSync(ENV_PATH, "utf8").split(/\r?\n/).find((l) => l.startsWith("MNEMONIC="));
  const m = line?.slice("MNEMONIC=".length).trim().replace(/^"|"$/g, "");
  if (!m) throw new Error("MNEMONIC missing in scripts/.env");
  return m;
}

export async function loadAccount(): Promise<UnifiedAccount> {
  return deriveUnifiedAccount(readMnemonic());
}

export function pqcKeypairOf(account: UnifiedAccount) {
  return derivePqcCanonical(account.cosmos, readMnemonic());
}

export function walletClientOf(account: UnifiedAccount) {
  return createWalletClient({
    chain: hankoChain,
    transport: http(EVM_RPC),
    account: privateKeyToAccount(account.privateKey as `0x${string}`),
  });
}

/** uqor balance of the qor1 address (6 decimals). */
export async function uqorBalance(cosmos: string): Promise<bigint> {
  const r = (await sdk.rest.get(`/cosmos/bank/v1beta1/balances/${cosmos}`)) as {
    balances?: { denom: string; amount: string }[];
  };
  return BigInt(r.balances?.find((b) => b.denom === "uqor")?.amount ?? "0");
}

/** Sign (EthNativeSigner, hybrid) and broadcast Cosmos messages from the unified account. */
export async function broadcast(account: UnifiedAccount, messages: any[], gas = "400000", feeUqor = "40000"): Promise<any> {
  const transport = await StargateClient.connect(RPC);
  try {
    const signer = new EthNativeSigner(account, { rest: REST });
    const base = (await sdk.rest.get(`/cosmos/auth/v1beta1/accounts/${account.cosmos}`)) as any;
    return await signer.signAndBroadcast(transport, {
      chainId: CHAIN_ID,
      accountNumber: BigInt(base.account.account_number),
      sequence: BigInt(base.account.sequence),
      messages,
      fee: { amount: [{ denom: "uqor", amount: feeUqor }], gas },
    });
  } finally {
    transport.disconnect();
  }
}

export const txLink = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const addrLink = (a: string) => `${EXPLORER}/address/${a}?network=testnet`;

export function writeJson(path: string, v: unknown) {
  writeFileSync(path, JSON.stringify(v, big, 2) + "\n");
}
