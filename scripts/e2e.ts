// Hanko end-to-end proof on the real QoreChain testnet (qorechain-diana).
// Run: scripts/node_modules/.bin/tsx scripts/e2e.ts   (idempotent: re-runs skip finished steps)
// Uses the web app's own crypto library (web/src/lib/ballot.ts). Secrets live in git-ignored files
// (scripts/.env.e2e mnemonics, scripts/.e2e-keys.json KEM seeds, scripts/.e2e-state.json progress); never printed.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  bank, buildRegisterPqcKeyMsg, clearPqcStatusCache, derivePqcCanonical, deriveUnifiedAccount, fetchEvmWindow,
  fetchPqcStatus, generateMnemonic, openEvmWindowMsg, pqcSign, signProofOfPossession, type UnifiedAccount,
} from "@qorechain/sdk";
import {
  BaseError, ContractFunctionRevertedError, bytesToHex, encodeFunctionData, hexToBytes, parseEventLogs,
  stringToBytes, type Hex,
} from "viem";
import { generateSealKeys, sealKeysFromSeed, fromHex, toHex as sealHex, type SealKeyPair } from "../web/node_modules/@qorechain/qoreseal/dist/index.js";
import * as B from "../web/src/lib/ballot.ts";
import {
  ARTIFACT_PATH, CHAIN_ID, DEPLOYMENT_PATH, EVM_CHAIN_ID, EXPLORER, REST, big, broadcast, publicClient, loadAccount,
  uqorBalance, walletClientOf, writeJson, txLink,
} from "./lib.ts";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const ENV_E2E = here("./.env.e2e");
const KEYS_PATH = here("./.e2e-keys.json");
const STATE_PATH = here("./.e2e-state.json");
const PROOFS_DIR = here("../proofs");

const artifact = JSON.parse(readFileSync(ARTIFACT_PATH, "utf8"));
const ABI = artifact.abi;
const dep = JSON.parse(readFileSync(DEPLOYMENT_PATH, "utf8"));
const HANKO = dep.address as Hex;

const NAMES = ["K0", "K1", "K2", "V0", "V1", "V2"] as const;
type Name = (typeof NAMES)[number];
const FUND_UQOR = 1_000_000n; // 1 QOR each (registration fee is 0.04 QOR; the rest stays in the actor)
const CLOSE_AFTER = 150; // seconds after the latest block time
const REVEAL = 600;
const QUESTION = "Which workshop helped you most?";
const OPTIONS = ["Rust for the EVM", "Post-quantum basics", "Shipping a dApp"];

// ------------------------------------------------------------------ state
interface Row {
  step: string; label: string; actor?: string; hash?: string; link?: string; gasUsed?: string;
  status?: string; expected?: string; actual?: string; decoded?: unknown;
}
interface State { startUqor?: string; rows: Row[]; done: Record<string, unknown>; }
const state: State = existsSync(STATE_PATH) ? JSON.parse(readFileSync(STATE_PATH, "utf8")) : { rows: [], done: {} };
const save = () => writeFileSync(STATE_PATH, JSON.stringify(state, big, 2));
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function addRow(r: Row) { state.rows.push(r); save(); }

// ------------------------------------------------------------------ actors
interface Actor { name: Name; account: UnifiedAccount; evm: Hex; pqc: ReturnType<typeof derivePqcCanonical>; }
if (!existsSync(ENV_E2E)) {
  writeFileSync(ENV_E2E, NAMES.map((n) => `${n}="${generateMnemonic(256)}"`).join("\n") + "\n", { mode: 0o600 });
  log("generated scripts/.env.e2e (git-ignored)");
}
const mnemonics: Record<string, string> = {};
for (const line of readFileSync(ENV_E2E, "utf8").split(/\r?\n/)) {
  const m = line.match(/^(\w+)="?([^"]*)"?$/);
  if (m) mnemonics[m[1]] = m[2];
}
const actors = {} as Record<Name, Actor>;
for (const n of NAMES) {
  const account = await deriveUnifiedAccount(mnemonics[n]);
  actors[n] = { name: n, account, evm: account.evm as Hex, pqc: derivePqcCanonical(account.cosmos, mnemonics[n]) };
}
const relayerAcct = await loadAccount();
const relayer = walletClientOf(relayerAcct);
const relayerEvm = relayerAcct.evm as Hex;
const short = (a: string) => `${a.slice(0, 8)}…${a.slice(-4)}`;
log(`relayer ${relayerAcct.cosmos}; contract ${HANKO}`);

if (state.startUqor === undefined) { state.startUqor = (await uqorBalance(relayerAcct.cosmos)).toString(); save(); }

// ------------------------------------------------------------------ helpers
async function step<T>(name: string, fn: () => Promise<T>): Promise<T> {
  if (name in state.done) { log(`skip (done) ${name}`); return state.done[name] as T; }
  log(`>> ${name}`);
  const v = await fn();
  state.done[name] = v ?? true;
  save();
  return v;
}

function cosmosRow(step: string, label: string, actor: string, res: any) {
  const hash = String(res.transactionHash ?? res.txhash);
  addRow({ step, label, actor, hash, link: txLink(hash), gasUsed: String(res.gasUsed ?? res.gas_used ?? "n/a"), status: res.code ? "failed" : "success" });
  return hash;
}

const rd = <T = any>(functionName: string, args: readonly unknown[] = []) =>
  publicClient.readContract({ address: HANKO, abi: ABI, functionName, args } as never) as Promise<T>;

async function relay(stepName: string, label: string, actor: string, functionName: string, args: readonly unknown[], opts: { gas?: bigint; expectFail?: boolean; expected?: string } = {}) {
  const data = encodeFunctionData({ abi: ABI, functionName, args } as never);
  let gas = opts.gas;
  if (!gas) {
    const est = await publicClient.estimateGas({ account: relayerEvm, to: HANKO, data });
    gas = (est * 12n) / 10n; // tight: Diana floors charged gas at 50% of the limit
  }
  const hash = await relayer.sendTransaction({ to: HANKO, data, gas });
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
  const events = parseEventLogs({ abi: ABI, logs: receipt.logs, strict: false }).map((l: any) => ({
    event: l.eventName,
    args: Object.fromEntries(Object.entries(l.args ?? {}).map(([k, v]) => [k, typeof v === "string" && v.length > 100 ? `${v.slice(0, 18)}…(${(v.length - 2) / 2} B)` : v])),
  }));
  const ok = receipt.status === "success";
  addRow({
    step: stepName, label, actor, hash, link: txLink(hash), gasUsed: receipt.gasUsed.toString(),
    status: ok ? "success" : "reverted", expected: opts.expected ?? (opts.expectFail ? "reverts" : "success"),
    actual: ok ? "success" : "reverted", decoded: events,
  });
  if (!ok && !opts.expectFail) throw new Error(`${functionName} reverted unexpectedly (${hash})`);
  if (ok && opts.expectFail) throw new Error(`${functionName} succeeded but was expected to fail (${hash})`);
  return { hash, receipt, events };
}

/** eth_call the action and return the custom error name. */
async function simulateRevert(functionName: string, args: readonly unknown[]) {
  try {
    await publicClient.simulateContract({ address: HANKO, abi: ABI, functionName, args, account: relayerEvm } as never);
    return { reverted: false as const };
  } catch (e) {
    const be = e as BaseError;
    const re = be.walk?.((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null | undefined;
    return { reverted: true as const, errorName: re?.data?.errorName ?? "(undecoded)", errorArgs: re?.data?.args, message: be.shortMessage ?? String(e).slice(0, 200) };
  }
}

let checkedPrefix = false;
async function signDigest(actor: Actor, digest: Hex): Promise<Hex> {
  const msg = stringToBytes(`qorechain-msg-v1|${CHAIN_ID}|${digest.toLowerCase()}`);
  if (!checkedPrefix) {
    const onchain = await rd<Hex>("signArbitraryBytes", [digest]);
    if (onchain.toLowerCase() !== bytesToHex(msg).toLowerCase()) throw new Error("signing bytes differ from the contract's signArbitraryBytes");
    checkedPrefix = true;
  }
  return bytesToHex(pqcSign(actor.pqc.secretKey, msg));
}
const signWith = (actor: Actor, digest: Hex) => signDigest(actor, digest);

async function latestTs(): Promise<bigint> { return (await publicClient.getBlock()).timestamp; }

// ------------------------------------------------------------------ 1. fund + register PQ keys
await step("fund", async () => {
  const msgs: any[] = [];
  for (const n of NAMES) {
    if ((await uqorBalance(actors[n].account.cosmos)) >= 400_000n) continue;
    msgs.push(bank.send({ fromAddress: relayerAcct.cosmos, toAddress: actors[n].account.cosmos, amount: [{ denom: "uqor", amount: FUND_UQOR.toString() }] }));
  }
  if (!msgs.length) return "already funded";
  const res = await broadcast(relayerAcct, msgs, String(150_000 + 120_000 * msgs.length), String(15_000 + 12_000 * msgs.length));
  if (res.code) throw new Error(`fund failed: ${JSON.stringify(res, big).slice(0, 400)}`);
  const h = cosmosRow("1a", `Relayer funds ${msgs.length} actor accounts with 1 QOR each (bank send)`, "relayer", res);
  await sleep(4000);
  return h;
});

for (const n of NAMES) {
  await step(`register-pq-${n}`, async () => {
    const a = actors[n];
    const before = await fetchPqcStatus({ rest: REST, address: a.account.cosmos });
    if (before.registered) return "already registered";
    const proofOfPossession = signProofOfPossession({ chainId: CHAIN_ID, account: a.account.cosmos, keypair: a.pqc });
    const m = buildRegisterPqcKeyMsg(a.account.cosmos, { pqcKeypair: a.pqc, proofOfPossession });
    const res = await broadcast(a.account, [m]);
    if (res.code) throw new Error(`register ${n} failed: ${JSON.stringify(res, big).slice(0, 400)}`);
    const h = cosmosRow("1b", `Register ML-DSA-87 key for ${n}`, `${n} ${short(a.evm)}`, res);
    clearPqcStatusCache();
    for (let i = 0; i < 15; i++) {
      await sleep(2500);
      if ((await fetchPqcStatus({ rest: REST, address: a.account.cosmos })).registered) return h;
    }
    throw new Error(`${n}: PQ key not visible after registration`);
  });
}

// ------------------------------------------------------------------ 2. relayer window scoped to Hanko
await step("window", async () => {
  const w = await fetchEvmWindow({ rest: REST, address: relayerAcct.cosmos });
  const need = 40n;
  const scoped = w.allowedTargets.map((t) => t.toLowerCase()).includes(HANKO.toLowerCase());
  if (w.live && w.remainingTxs >= need && scoped && w.remainingValue > 20_000_000n) return "existing window reused";
  const res = await broadcast(relayerAcct, [
    openEvmWindowMsg({ sender: relayerAcct.cosmos, blocks: 3000, maxTxs: 50, maxValue: "50000000", allowedTargets: [HANKO] }),
  ]);
  if (res.code) throw new Error(`window failed: ${JSON.stringify(res, big).slice(0, 400)}`);
  const h = cosmosRow("2", "Relayer opens EVM window scoped to the Hanko contract (3000 blocks, 50 txs)", "relayer", res);
  await sleep(3000);
  const w2 = await fetchEvmWindow({ rest: REST, address: relayerAcct.cosmos });
  addRow({ step: "2", label: "Window status after opening", actor: "relayer", actual: `live=${w2.live} remainingTxs=${w2.remainingTxs} remainingBlocks=${w2.remainingBlocks} allowedTargets=${w2.allowedTargets.join(",")}` });
  return h;
});

// ------------------------------------------------------------------ 3. keyholder KEM keys
const keysFile: Record<string, { seed: string; publicKey: string }> = existsSync(KEYS_PATH) ? JSON.parse(readFileSync(KEYS_PATH, "utf8")) : {};
const kemKeys: Record<string, SealKeyPair> = {};
for (const n of ["K0", "K1", "K2"] as const) {
  if (!keysFile[n]) {
    const k = generateSealKeys();
    keysFile[n] = { seed: sealHex(k.seed), publicKey: sealHex(k.mlkemPublicKey) };
    writeFileSync(KEYS_PATH, JSON.stringify(keysFile, null, 2), { mode: 0o600 });
  }
  kemKeys[n] = sealKeysFromSeed(fromHex(keysFile[n].seed));
  if (sealHex(kemKeys[n].mlkemPublicKey) !== keysFile[n].publicKey) throw new Error(`${n}: key file damaged`);
}
for (const n of ["K0", "K1", "K2"] as const) {
  await step(`kem-${n}`, async () => {
    const a = actors[n];
    const pk = bytesToHex(kemKeys[n].mlkemPublicKey);
    const onchain = await rd<Hex>("kemKeyOf", [a.evm]);
    if (onchain.toLowerCase() === pk.toLowerCase()) return "already registered";
    const digest = await rd<Hex>("kemKeyDigest", [a.evm, pk]);
    const sig = await signDigest(a, digest);
    const r = await relay("3", `${n} registers its ML-KEM-1024 key (registerKemKey, ML-DSA signed)`, `${n} ${short(a.evm)}`, "registerKemKey", [a.evm, pk, sig], { expected: "success" });
    return r.hash;
  });
}

// ------------------------------------------------------------------ 4. create the poll
const KH = [actors.K0.evm, actors.K1.evm, actors.K2.evm] as const;
const VOTERS = [actors.V0.evm, actors.V1.evm, actors.V2.evm];
const pollInfo = await step("create-poll", async () => {
  const closesAt = (await latestTs()) + BigInt(CLOSE_AFTER);
  const args = [actors.V0.evm, QUESTION, OPTIONS, closesAt, BigInt(REVEAL), KH, VOTERS] as const;
  const digest = await rd<Hex>("pollDigest", args);
  const sig = await signDigest(actors.V0, digest);
  const r = await relay("4", `V0 creates the poll (createPoll, ML-DSA signed; closes at ${new Date(Number(closesAt) * 1000).toISOString()})`, `V0 ${short(actors.V0.evm)} (relayed)`, "createPoll", [...args, sig]);
  const ev: any = parseEventLogs({ abi: ABI, logs: r.receipt.logs, eventName: "PollCreated" })[0];
  return { pollId: ev.args.pollId.toString(), closesAt: closesAt.toString(), createBlock: r.receipt.blockNumber.toString(), hash: r.hash, createdAtTs: (await latestTs()).toString() };
}) as { pollId: string; closesAt: string; createBlock: string; hash: string };
const pollId = BigInt(pollInfo.pollId);
const closesAt = BigInt(pollInfo.closesAt);
const ctx: B.PollCtx = { chainId: EVM_CHAIN_ID, contract: HANKO, pollId };
log(`poll ${pollId}, closes at ${closesAt}`);

const pollKemKeys = (await rd<Hex[]>("getPollKemKeys", [pollId])).map((h) => hexToBytes(h)) as [Uint8Array, Uint8Array, Uint8Array];
for (let i = 0; i < 3; i++) {
  if (bytesToHex(pollKemKeys[i]).toLowerCase() !== bytesToHex(kemKeys[`K${i}`].mlkemPublicKey).toLowerCase()) throw new Error(`poll KEM snapshot ${i} differs from the keyholder's key`);
}

// ------------------------------------------------------------------ 5. votes (the app's crypto)
const tohex = (u: Uint8Array) => bytesToHex(u);
async function makeBallot(voter: Actor, option: number, signer: Actor = voter) {
  const sealed = await B.sealVote({ ctx, voter: voter.evm, option, kemKeys: pollKemKeys });
  const ct = tohex(sealed.ciphertext), env = sealed.envelopes.map(tohex) as [Hex, Hex, Hex];
  const digest = await rd<Hex>("ballotDigest", [pollId, voter.evm, ct, env]);
  const sig = await signWith(signer, digest);
  return { args: [pollId, voter.evm, ct, env, sig] as const, ct, env, sig };
}

const adv: Record<string, any> = (state.done["adv"] as any) ?? {};
const saveAdv = () => { state.done["adv"] = adv; save(); };

if (!("votes" in state.done)) {
  // Adversarial cases that must be refused, checked right after creation (before the voters vote).
  // (a) V1's ballot signed with K0's ML-DSA key
  const badKey = await makeBallot(actors.V1, 2, actors.K0);
  adv.a = { case: "(a) V1's ballot signed by the wrong key (K0's ML-DSA key)", expect: "BadPqcSignature", sim: await simulateRevert("castBallot", badKey.args) };
  // (c) non-allowlisted account (K0) votes with its own valid signature
  const notElig = await makeBallot(actors.K0, 0);
  adv.c = { case: "(c) non-allowlisted account K0 casts a validly signed ballot", expect: "NotEligible", sim: await simulateRevert("castBallot", notElig.args) };
  // (d) tally before close
  const tl = [1n, 1n, 1n];
  const tdig = await rd<Hex>("tallyDigest", [pollId, actors.K0.evm, tl, 0n]);
  const tsig = await signDigest(actors.K0, tdig);
  const tallyArgs = [pollId, actors.K0.evm, tl, 0n, tsig] as const;
  adv.d = { case: "(d) postTally before the poll closes", expect: "PollNotClosed", sim: await simulateRevert("postTally", tallyArgs) };
  saveAdv();
  log("sims a,c,d:", adv.a.sim.errorName, adv.c.sim.errorName, adv.d.sim.errorName);

  // mined failures (cheap, explicit gas) for (a) and (d)
  if ((await latestTs()) < closesAt - 60n) {
    const r = await relay("6a", "ADVERSARIAL (a): V1 ballot, wrong ML-DSA key, mined and reverted", "relayer", "castBallot", badKey.args, { gas: 900_000n, expectFail: true, expected: "reverts (BadPqcSignature)" });
    adv.a.minedTx = r.hash; adv.a.minedGas = r.receipt.gasUsed.toString();
    const r2 = await relay("6d", "ADVERSARIAL (d): K0 postTally before close, mined and reverted", "relayer", "postTally", tallyArgs, { gas: 300_000n, expectFail: true, expected: "reverts (PollNotClosed)" });
    adv.d.minedTx = r2.hash; adv.d.minedGas = r2.receipt.gasUsed.toString();
    saveAdv();
  }

  // The real votes
  const votes: Record<string, any> = {};
  const castOne = async (label: string, who: Actor, option: number, b?: Awaited<ReturnType<typeof makeBallot>>) => {
    const ballot = b ?? (await makeBallot(who, option));
    const r = await relay("5", label, `${who.name} ${short(who.evm)} (relayed)`, "castBallot", ballot.args);
    return { ballot, hash: r.hash, receipt: r.receipt };
  };
  const v0 = await castOne("V0 votes option 0 (castBallot, ML-DSA signed)", actors.V0, 0);
  const v1 = await castOne("V1 votes option 2", actors.V1, 2);
  const v2a = await castOne("V2 votes option 0 (first ballot)", actors.V2, 0);
  const v2b = await castOne("V2 RE-VOTES option 1 (second ballot; latest wins)", actors.V2, 1);
  votes.txs = [v0.hash, v1.hash, v2a.hash, v2b.hash];

  // (b) V2's OLD signed ballot resubmitted after the re-vote
  adv.b = { case: "(b) V2's OLD first ballot (valid when signed) resubmitted after the re-vote", expect: "BadPqcSignature", sim: await simulateRevert("castBallot", v2a.ballot.args) };
  log("sim b:", adv.b.sim.errorName);
  const remaining = closesAt - (await latestTs());
  if (remaining > 25n) {
    const r = await relay("6b", "ADVERSARIAL (b): V2 old ballot resubmitted, mined and reverted", "relayer", "castBallot", v2a.ballot.args, { gas: 900_000n, expectFail: true, expected: "reverts (BadPqcSignature)" });
    adv.b.minedTx = r.hash; adv.b.minedGas = r.receipt.gasUsed.toString();
  } else adv.b.minedTx = "skipped (poll about to close)";
  const remaining2 = closesAt - (await latestTs());
  if (remaining2 > 20n) {
    const nb = await makeBallot(actors.K0, 0);
    const r = await relay("6c", "ADVERSARIAL (c): non-allowlisted K0 votes, mined and reverted", "relayer", "castBallot", nb.args, { gas: 900_000n, expectFail: true, expected: "reverts (NotEligible)" });
    adv.c.minedTx = r.hash; adv.c.minedGas = r.receipt.gasUsed.toString();
  } else adv.c.minedTx = "skipped (poll about to close)";
  saveAdv();
  state.done["votes"] = votes;
  save();
}

// Plaintext check on every ballot tx: calldata, logs, and the sealed ballot itself must hold no option JSON.
await step("no-plaintext", async () => {
  const votes = state.done["votes"] as any;
  const needles = ['{"o":', '"o":', '"n":'].map((s) => bytesToHex(stringToBytes(s)).slice(2));
  const found: string[] = [];
  const checked: string[] = [];
  for (const h of votes.txs as Hex[]) {
    const tx = await publicClient.getTransaction({ hash: h });
    const rc = await publicClient.getTransactionReceipt({ hash: h });
    const blob = (tx.input + rc.logs.map((l) => l.data).join("")).toLowerCase();
    for (const nd of needles) if (blob.includes(nd)) found.push(`${h}:${nd}`);
    checked.push(`${h} (${(blob.length - 2) / 2} B)`);
  }
  if (found.length) throw new Error(`plaintext vote markers found on chain: ${found.join(", ")}`);
  addRow({ step: "5b", label: "Confidentiality check: calldata and event data of all 4 ballot txs contain no option JSON markers", actor: "script", expected: "no marker ({\"o\":, \"o\":, \"n\":) in any ballot tx input or log", actual: `none found in ${checked.length} txs`, decoded: checked });
  return "ok";
});

// ------------------------------------------------------------------ 7. wait for close, reshare, count, tally
await step("wait-close", async () => {
  while ((await latestTs()) <= closesAt) { log(`waiting for close (${closesAt - (await latestTs())}s)`); await sleep(5000); }
  return "closed";
});
log("poll status:", await rd("status", [pollId]));

async function loadBallots(): Promise<B.BallotInput[]> {
  const logs = await publicClient.getLogs({
    address: HANKO, event: ABI.find((x: any) => x.name === "BallotCast"), args: { pollId }, fromBlock: BigInt(pollInfo.createBlock), toBlock: "latest",
  } as never) as any[];
  return logs.map((l) => ({
    ballotId: l.args.ballotId, voter: l.args.voter, ciphertext: hexToBytes(l.args.ciphertext),
    envelopes: l.args.envelopes.map((e: Hex) => hexToBytes(e)) as [Uint8Array, Uint8Array, Uint8Array],
  }));
}
const ballots = await loadBallots();
log(`${ballots.length} BallotCast events on chain (expect 4)`);
if (ballots.length !== 4) throw new Error(`expected 4 BallotCast events, saw ${ballots.length}`);

const khIdx = { K0: 0, K1: 1, K2: 2 } as const;
const myItems: Record<string, B.ResharePayloadItem[]> = {};
for (const n of ["K0", "K1"] as const) {
  myItems[n] = B.openMyShares({ ctx, khIndex: khIdx[n], keys: kemKeys[n], ballots });
  await step(`reshare-${n}`, async () => {
    const payload = tohex(B.buildResharePayload({ ctx, khIndex: khIdx[n], items: myItems[n], kemKeys: pollKemKeys }));
    const digest = await rd<Hex>("reshareDigest", [pollId, actors[n].evm, payload]);
    const sig = await signDigest(actors[n], digest);
    const r = await relay("7a", `${n} posts reshares (its opened shares, sealed to the other two keyholders)`, `${n} ${short(actors[n].evm)} (relayed)`, "postReshares", [pollId, actors[n].evm, payload, sig]);
    return r.hash;
  });
}
myItems.K2 = B.openMyShares({ ctx, khIndex: 2, keys: kemKeys.K2, ballots });

async function resharesOf(n: "K0" | "K1"): Promise<Hex> {
  const logs = await publicClient.getLogs({
    address: HANKO, event: ABI.find((x: any) => x.name === "Reshared"), args: { pollId, keyholder: actors[n].evm }, fromBlock: BigInt(pollInfo.createBlock), toBlock: "latest",
  } as never) as any[];
  if (!logs.length) throw new Error(`no Reshared event for ${n}`);
  return logs[logs.length - 1].args.payload as Hex;
}

const counts: Record<string, B.CountResult> = {};
for (const [me, other] of [["K0", "K1"], ["K1", "K0"]] as const) {
  const otherPayload = hexToBytes(await resharesOf(other));
  const otherShares = B.openResharePayload({ ctx, fromIndex: khIdx[other], keys: kemKeys[me], payload: otherPayload });
  const myShares = new Map(myItems[me].map((i) => [i.b, i.s]));
  counts[me] = await B.countBallots({ ctx, optionCount: OPTIONS.length, ballots, myShares, otherShares });
  log(`${me} counted`, JSON.stringify(counts[me]));
}
if (JSON.stringify(counts.K0) !== JSON.stringify(counts.K1)) throw new Error("K0 and K1 counts differ");
const expectedTotals = [1, 1, 1];
if (JSON.stringify(counts.K0.totals) !== JSON.stringify(expectedTotals) || counts.K0.spoiled !== 0) {
  throw new Error(`unexpected counted result ${JSON.stringify(counts.K0)} (expected [1,1,1] spoiled 0)`);
}

// K2 alone, only its own shares: offline assertion, cannot decrypt anything.
await step("k2-alone", async () => {
  const myShares = new Map(myItems.K2.map((i) => [i.b, i.s]));
  const alone = await B.countBallots({ ctx, optionCount: OPTIONS.length, ballots, myShares, otherShares: new Map() });
  const twice = await B.countBallots({ ctx, optionCount: OPTIONS.length, ballots, myShares, otherShares: myShares });
  const ok = alone.spoiled === 3 && alone.totals.every((t) => t === 0) && twice.totals.every((t) => t === 0);
  addRow({
    step: "7c", label: "K2 counts alone from only its own share (offline assertion, no tx)", actor: "K2",
    expected: "cannot decrypt: 0 votes recovered, all 3 latest ballots unreadable",
    actual: `alone: totals ${JSON.stringify(alone.totals)} spoiled ${alone.spoiled}; own share used twice: totals ${JSON.stringify(twice.totals)}`,
    status: ok ? "success" : "FAILED",
  });
  if (!ok) throw new Error("K2 alone was able to decrypt something");
  return { alone, twice };
});

for (const n of ["K0", "K1"] as const) {
  await step(`tally-${n}`, async () => {
    const totals = counts[n].totals.map((t) => BigInt(t));
    const spoiled = BigInt(counts[n].spoiled);
    const digest = await rd<Hex>("tallyDigest", [pollId, actors[n].evm, totals, spoiled]);
    const sig = await signDigest(actors[n], digest);
    const r = await relay("7b", `${n} posts signed tally ${JSON.stringify(counts[n].totals)}, spoiled ${counts[n].spoiled} (postTally)`, `${n} ${short(actors[n].evm)} (relayed)`, "postTally", [pollId, actors[n].evm, totals, spoiled, sig]);
    return r.hash;
  });
}

// ------------------------------------------------------------------ 8. final read + proofs
const STATUS = ["Open", "Counting", "Disputed", "Finalized", "CouldNotCount"];
const [finalized, totalsOut, spoiledOut] = await rd<[boolean, bigint[], bigint]>("getResult", [pollId]);
const statusNum = Number(await rd("status", [pollId]));
const result = { finalized, totals: totalsOut.map(Number), spoiled: Number(spoiledOut), status: STATUS[statusNum] };
log("getResult", JSON.stringify(result));
if (!finalized || JSON.stringify(result.totals) !== "[1,1,1]" || result.spoiled !== 0) throw new Error(`final result wrong: ${JSON.stringify(result)}`);
for (const k of ["a", "b", "c", "d"]) {
  if (!adv[k]?.sim?.reverted || adv[k].sim.errorName !== adv[k].expect) throw new Error(`adversarial ${k} not refused as expected: ${JSON.stringify(adv[k]?.sim)}`);
}

const endUqor = await uqorBalance(relayerAcct.cosmos);
let actorsHold = 0n;
for (const n of NAMES) actorsHold += await uqorBalance(actors[n].account.cosmos);
const outflow = BigInt(state.startUqor!) - endUqor;
const spent = {
  relayerStartQOR: Number(BigInt(state.startUqor!)) / 1e6, relayerEndQOR: Number(endUqor) / 1e6,
  relayerOutflowQOR: Number(outflow) / 1e6, retainedByActorsQOR: Number(actorsHold) / 1e6,
  netBurnedQOR: Number(outflow - actorsHold) / 1e6,
};

const totalGas = state.rows.reduce((s, r) => s + (r.gasUsed && /^\d+$/.test(r.gasUsed) ? BigInt(r.gasUsed) : 0n), 0n);
mkdirSync(PROOFS_DIR, { recursive: true });
const run = {
  note: "Run by script with the app's crypto library; the browser QoreX path is proven separately.",
  chain: CHAIN_ID, evmChainId: EVM_CHAIN_ID, contract: HANKO, pollId: pollId.toString(), closesAt: Number(closesAt),
  actors: Object.fromEntries(NAMES.map((n) => [n, { evm: actors[n].evm, qor1: actors[n].account.cosmos }])),
  relayer: { evm: relayerEvm, qor1: relayerAcct.cosmos },
  steps: state.rows, adversarial: adv, finalResult: result, spent, totalGasUsedAcrossRows: totalGas.toString(),
  generatedAt: new Date().toISOString(),
};
writeJson(`${PROOFS_DIR}/e2e-run.json`, run);

const esc = (s: unknown) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
const link = (r: Row) => (r.hash ? `[${r.hash.slice(0, 10)}…](${r.link})` : "n/a");
let md = `# Hanko on-chain end-to-end run (qorechain-diana)\n\n`;
md += `**Run by script with the app's crypto library; the browser QoreX path is proven separately.**\n\n`;
md += `- Contract: [${HANKO}](${EXPLORER}/address/${HANKO}?network=testnet)\n- Poll id: **${pollId}** ("${QUESTION}", 3 options, 3 keyholders, allowlist of 3 voters)\n`;
md += `- Final \`getResult(${pollId})\`: finalized=${result.finalized}, totals=${JSON.stringify(result.totals)}, spoiled=${result.spoiled}, status=${result.status}\n`;
md += `- Expected: V0 option 0, V1 option 2, V2 re-voted option 1 (latest counts) gives [1,1,1], spoiled 0. Actual matches.\n`;
md += `- Relayer spend: outflow ${spent.relayerOutflowQOR} QOR, of which ${spent.retainedByActorsQOR} QOR sits in the actor accounts; **net burned in fees ${spent.netBurnedQOR} QOR**.\n`;
md += `- Every action is authorised by the actor's ML-DSA-87 signature (verified on chain by pqcVerify); one relayer account (with a Hanko-scoped EVM window) submitted all contract txs.\n\n`;
md += `## Transactions and checks\n\n| Step | What | Actor | Tx | Gas used | Expected | Actual | Decoded result |\n|---|---|---|---|---|---|---|---|\n`;
for (const r of state.rows) {
  const dec = Array.isArray(r.decoded) ? r.decoded.map((e: any) => (e.event ? `${e.event}(${Object.entries(e.args).filter(([k]) => ["pollId", "ballotId", "voter", "keyholder", "account", "totals", "spoiled", "digest"].includes(k)).map(([k, v]) => `${k}=${Array.isArray(v) ? `[${v}]` : v}`).join(", ")})` : String(e))).join("; ") : "";
  md += `| ${esc(r.step)} | ${esc(r.label)} | ${esc(r.actor)} | ${link(r)} | ${esc(r.gasUsed ?? "")} | ${esc(r.expected ?? "success")} | ${esc(r.actual ?? r.status ?? "")} | ${esc(dec)} |\n`;
}
md += `\n## Adversarial cases (each must be refused)\n\n| Case | Expected revert | eth_call result | Mined failed tx |\n|---|---|---|---|\n`;
for (const k of ["a", "b", "c", "d"]) {
  const a = adv[k];
  const mined = a.minedTx && String(a.minedTx).startsWith("0x") ? `[${String(a.minedTx).slice(0, 10)}…](${EXPLORER}/tx/${a.minedTx}) (gas ${a.minedGas})` : esc(a.minedTx ?? "not mined");
  md += `| ${esc(a.case)} | ${a.expect} | ${a.sim.reverted ? `reverted: **${a.sim.errorName}**` : "DID NOT REVERT"} | ${mined} |\n`;
}
md += `\n## Final state\n\n\`getResult(${pollId})\` = \`(finalized=${result.finalized}, totals=${JSON.stringify(result.totals)}, spoiled=${result.spoiled})\`; \`status(${pollId})\` = ${result.status}.\n`;
md += `\nSum of gas used across the rows above: ${totalGas}.\n`;
writeFileSync(`${PROOFS_DIR}/E2E.md`, md);
log("wrote proofs/e2e-run.json and proofs/E2E.md; spent", JSON.stringify(spent));
