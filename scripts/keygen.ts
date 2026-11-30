import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { deriveUnifiedAccount, generateMnemonic } from "@qorechain/sdk";
import { ENV_PATH } from "./lib.ts";

// Refuse to run unless scripts/.env is git-ignored (never leak the secret).
const root = fileURLToPath(new URL("..", import.meta.url));
try {
  execSync("git check-ignore -q scripts/.env", { cwd: root });
} catch {
  console.error("scripts/.env is not git-ignored. Add it to .gitignore first.");
  process.exit(1);
}
if (existsSync(ENV_PATH) && /^MNEMONIC=/m.test(readFileSync(ENV_PATH, "utf8"))) {
  console.error("scripts/.env already holds a deployer. Delete it to generate a new one.");
  process.exit(1);
}
const mnemonic = generateMnemonic(256);
const account = await deriveUnifiedAccount(mnemonic);
writeFileSync(ENV_PATH, `MNEMONIC="${mnemonic}"\n`, { mode: 0o600 });
console.log(`qor1 address: ${account.cosmos}`);
console.log(`EVM address:  ${account.evm}`);
console.log("Secret written to scripts/.env (git-ignored). Fund the qor1 address from the faucet.");
