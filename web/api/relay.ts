// Hanko relay (Vercel serverless, Node). Submits already-signed Hanko actions and pays the gas.
// It cannot forge anything: every action carries the actor's ML-DSA-87 signature, verified on chain.
// Secrets: HANKO_RELAYER_MNEMONIC (Vercel env only). Never logged.
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  http,
  isAddress,
  parseAbi,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

declare const process: { env: Record<string, string | undefined> };
const HANKO = (process.env.HANKO_ADDRESS || process.env.VITE_HANKO_ADDRESS || "0x0527b51e3af8eeb53d63edaba32f2064c512af78") as Hex;
const CHAIN_ID = "qorechain-diana";
const REST = "https://api-testnet.qore.host";
const RPC = "https://rpc-testnet.qore.host";
const EVM_RPC = "https://evm-testnet.qore.host";

export const RELAY_ABI = parseAbi([
  "function castBallot(uint256 pollId, address voter, bytes ciphertext, bytes[3] envelopes, bytes pqSig)",
  "function createPoll(address creator, string question, string[] options, uint64 closesAt, uint64 revealWindow, address[3] keyholders, address[] voters, bytes pqSig) returns (uint256)",
  "function postReshares(uint256 pollId, address keyholder, bytes payload, bytes pqSig)",
  "function postTally(uint256 pollId, address keyholder, uint256[] totals, uint256 spoiled, bytes pqSig)",
  "function registerKemKey(address account, bytes kemPublicKey, bytes pqSig)",
  "error AlreadyFinalized()",
  "error AlreadyPosted()",
  "error AlreadyReshared()",
  "error BadCiphertextSize()",
  "error BadEnvelopeSize()",
  "error BadKemKeyLength()",
  "error BadKeyholders()",
  "error BadOptionCount()",
  "error BadPqcSignature()",
  "error BadRevealWindow()",
  "error BadTotalsLength()",
  "error ClosesInPast()",
  "error DuplicateBallot()",
  "error InvalidChainId()",
  "error KeyholderWithoutKemKey(address account)",
  "error NoPqKey(address account)",
  "error NotEligible()",
  "error NotKeyholder(address account)",
  "error PayloadTooLarge()",
  "error PollClosed()",
  "error PollNotClosed()",
  "error PrecompileUnavailable()",
  "error RevealOver()",
  "error TotalMismatch(uint256 counted, uint256 expected)",
  "error UnknownPoll()",
]);

export const ALLOWED_FNS = ["registerKemKey", "createPoll", "castBallot", "postReshares", "postTally"] as const;
export type RelayFn = (typeof ALLOWED_FNS)[number];
export const MAX_BODY = 100 * 1024;

type Check = (v: unknown) => unknown; // returns the decoded value or throws
const bad = (m: string): never => {
  throw new Error(m);
};
const addr: Check = (v) => (typeof v === "string" && isAddress(v) ? v : bad("bad address"));
const hex = (max: number): Check => (v) =>
  typeof v === "string" && /^0x([0-9a-fA-F]{2})*$/.test(v) && (v.length - 2) / 2 <= max ? v : bad("bad bytes");
const uint: Check = (v) => {
  if ((typeof v === "string" && /^\d{1,78}$/.test(v)) || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0)) return BigInt(v);
  return bad("bad number");
};
const str = (max: number): Check => (v) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : bad("bad string"));
const arr = (item: Check, min: number, max: number): Check => (v) =>
  Array.isArray(v) && v.length >= min && v.length <= max ? v.map(item) : bad("bad array");

const SIG = hex(5000);
const SCHEMA: Record<RelayFn, Check[]> = {
  registerKemKey: [addr, hex(1568), SIG],
  createPoll: [addr, str(500), arr(str(200), 2, 10), uint, uint, arr(addr, 3, 3), arr(addr, 0, 500), SIG],
  castBallot: [uint, addr, hex(2048), arr(hex(4096), 3, 3), SIG],
  postReshares: [uint, addr, hex(64 * 1024), SIG],
  postTally: [uint, addr, arr(uint, 1, 10), uint, SIG],
};

/** Pure: checks the allowlist and argument shapes. Returns decoded args (bigints) or an error. No network. */
export function validateRelayRequest(body: unknown): { ok: true; fn: RelayFn; args: unknown[] } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "bad request" };
  const { fn, args } = body as { fn?: unknown; args?: unknown };
  if (typeof fn !== "string" || !(ALLOWED_FNS as readonly string[]).includes(fn)) return { ok: false, error: "function not allowed" };
  const schema = SCHEMA[fn as RelayFn];
  if (!Array.isArray(args) || args.length !== schema.length) return { ok: false, error: "wrong number of arguments" };
  try {
    return { ok: true, fn: fn as RelayFn, args: schema.map((c, i) => c(args[i])) };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

// ---- rate limit (in memory, per instance)
const hits = new Map<string, number[]>();
function limited(ip: string): boolean {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 30;
}

// ---- serialized sends
let chain: Promise<unknown> = Promise.resolve();
const serial = <T,>(fn: () => Promise<T>): Promise<T> => {
  const p = chain.then(fn, fn);
  chain = p.catch(() => undefined);
  return p;
};

const evmChain = defineChain({
  id: 9800,
  name: CHAIN_ID,
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [EVM_RPC] } },
});
const publicClient = createPublicClient({ chain: evmChain, transport: http(EVM_RPC) });

async function ensureWindow(sdk: typeof import("@qorechain/sdk"), cosmos: string, account: any) {
  const w = await sdk.fetchEvmWindow({ rest: REST, address: cosmos });
  const scoped = w.allowedTargets.map((t: string) => t.toLowerCase()).includes(HANKO.toLowerCase());
  if (w.live && scoped && w.remainingTxs >= 3n && w.remainingBlocks >= 3n) return;
  const { StargateClient } = await import("@cosmjs/stargate");
  const transport = await StargateClient.connect(RPC);
  try {
    const signer = new sdk.EthNativeSigner(account, { rest: REST });
    const base = (await sdk.createClient({ network: "testnet", endpoints: { rest: REST, rpc: RPC, evmRpc: EVM_RPC } }).rest.get(
      `/cosmos/auth/v1beta1/accounts/${cosmos}`,
    )) as any;
    const res: any = await signer.signAndBroadcast(transport, {
      chainId: CHAIN_ID,
      accountNumber: BigInt(base.account.account_number),
      sequence: BigInt(base.account.sequence),
      messages: [sdk.openEvmWindowMsg({ sender: cosmos, blocks: 3000, maxTxs: 200, maxValue: "50000000", allowedTargets: [HANKO] })],
      fee: { amount: [{ denom: "uqor", amount: "40000" }], gas: "400000" },
    });
    if (res.code) throw new Error("relayer could not open its transaction window");
  } finally {
    transport.disconnect();
  }
  await new Promise((r) => setTimeout(r, 4000));
}

function send(res: any, status: number, body: unknown) {
  res.status(status).setHeader("content-type", "application/json").send(JSON.stringify(body));
}

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") return send(res, 405, { error: "POST only" });
  const len = Number(req.headers["content-length"] ?? 0);
  if (len > MAX_BODY) return send(res, 413, { error: "request too large" });
  const ip = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() || "unknown";
  if (limited(ip)) return send(res, 429, { error: "too many requests" });

  let body = req.body;
  if (typeof body === "string") {
    if (body.length > MAX_BODY) return send(res, 413, { error: "request too large" });
    try {
      body = JSON.parse(body);
    } catch {
      return send(res, 400, { error: "bad json" });
    }
  }
  const v = validateRelayRequest(body);
  if (!v.ok) return send(res, 400, { error: v.error });

  const mnemonic = process.env.HANKO_RELAYER_MNEMONIC;
  if (!mnemonic) return send(res, 503, { error: "relay not configured" });

  try {
    const sdk = await import("@qorechain/sdk");
    const acct = await sdk.deriveUnifiedAccount(mnemonic);
    const relayer = privateKeyToAccount(acct.privateKey as Hex);
    const data = encodeFunctionData({ abi: RELAY_ABI, functionName: v.fn, args: v.args } as never);

    // simulate first: a revert returns 400 with the error name and sends nothing
    try {
      await publicClient.call({ account: relayer.address, to: HANKO, data });
    } catch (e) {
      const be = e as BaseError;
      const re = be.walk?.((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null | undefined;
      let name = re?.data?.errorName;
      if (!name) {
        try {
          await publicClient.simulateContract({ address: HANKO, abi: RELAY_ABI, functionName: v.fn, args: v.args, account: relayer.address } as never);
        } catch (e2) {
          const r2 = (e2 as BaseError).walk?.((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null | undefined;
          name = r2?.data?.errorName;
        }
      }
      if (name) return send(res, 400, { error: name, reverted: true });
      return send(res, 502, { error: "chain unreachable" });
    }

    const txHash = await serial(async () => {
      await ensureWindow(sdk, acct.cosmos, acct);
      const est = await publicClient.estimateGas({ account: relayer.address, to: HANKO, data });
      const nonce = await publicClient.getTransactionCount({ address: relayer.address, blockTag: "pending" });
      const wallet = createWalletClient({ chain: evmChain, transport: http(EVM_RPC), account: relayer });
      return wallet.sendTransaction({ to: HANKO, data, gas: (est * 12n) / 10n, nonce });
    });
    return send(res, 200, { txHash });
  } catch (e) {
    return send(res, 502, { error: "relay failed: " + String((e as Error).message ?? e).slice(0, 160).replace(/(\b\w+\s){11,}\w+/g, "[redacted]") });
  }
}
