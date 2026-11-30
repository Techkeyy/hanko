// Hanko spike: Shamir 2-of-3 over a random AES key, each share sealed to one ML-KEM-1024 keyholder (QoreSeal).
import { generateSealKeys, recipientOf, seal, open, ML_KEM_1024_PUBLIC_KEY_LENGTH, ML_KEM_1024_SECRET_KEY_LENGTH } from "@qorechain/qoreseal";
import { split, combine } from "shamir-secret-sharing";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const CHAIN = "qorechain-diana";
const PURPOSE = "hanko-share-v1";
const AAD = new TextEncoder().encode("hanko|poll1|ballot1");
const BAD_AAD = new TextEncoder().encode("hanko|poll1|ballot2");
const eq = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

const keyholders = [generateSealKeys(), generateSealKeys(), generateSealKeys()];
assert.equal(keyholders[0].mlkemPublicKey.length, ML_KEM_1024_PUBLIC_KEY_LENGTH);
assert.equal(keyholders[0].mlkemSecretKey.length, ML_KEM_1024_SECRET_KEY_LENGTH);
console.log(`ML-KEM-1024 keypairs: pk ${keyholders[0].mlkemPublicKey.length} B, sk ${keyholders[0].mlkemSecretKey.length} B (+ X25519 32 B each)`);

const aesKey = new Uint8Array(randomBytes(32));
const shares = await split(aesKey, 3, 2);
console.log(`Shamir 2-of-3: ${shares.length} shares of ${shares[0].length} B`);

for (const mode of ["hybrid", "mlkem"]) {
  const envs = shares.map((s, i) =>
    seal({ chainId: CHAIN, purpose: PURPOSE, recipients: [recipientOf(keyholders[i])], plaintext: s, aad: AAD, mode }),
  );
  console.log(`[${mode}] envelope sizes (1 recipient, 33 B share): ${envs.map((e) => e.length).join(", ")} B`);

  // open two shares (keyholders 0 and 2), combine
  const o0 = open({ chainId: CHAIN, purpose: PURPOSE, envelope: envs[0], keys: keyholders[0], aad: AAD });
  const o2 = open({ chainId: CHAIN, purpose: PURPOSE, envelope: envs[2], keys: keyholders[2], aad: AAD });
  const recovered = await combine([o0, o2]);
  assert.ok(eq(recovered, aesKey), "recovered key matches");
  console.log(`[${mode}] OK: 2 of 3 opened, combined, AES key recovered`);

  // one share alone does not give the key
  const lone = await combine([o0]).catch(() => null);
  assert.ok(!lone || !eq(lone, aesKey), "1 share must not recover the key");
  console.log(`[${mode}] OK: 1 share does not recover the key`);

  // wrong recipient
  assert.throws(() => open({ chainId: CHAIN, purpose: PURPOSE, envelope: envs[0], keys: keyholders[1], aad: AAD }));
  console.log(`[${mode}] OK: wrong recipient fails`);
  // wrong AAD
  assert.throws(() => open({ chainId: CHAIN, purpose: PURPOSE, envelope: envs[0], keys: keyholders[0], aad: BAD_AAD }));
  console.log(`[${mode}] OK: wrong AAD fails`);
  // wrong purpose / chain
  assert.throws(() => open({ chainId: CHAIN, purpose: "other", envelope: envs[0], keys: keyholders[0], aad: AAD }));
  console.log(`[${mode}] OK: wrong purpose fails`);
}

// one envelope to all 3 keyholders (ballot sealed N-recipient) sizes
for (const n of [3]) {
  const e = seal({ chainId: CHAIN, purpose: PURPOSE, recipients: keyholders.map(recipientOf), plaintext: new Uint8Array(32), aad: AAD });
  console.log(`hybrid envelope, ${n} recipients, 32 B plaintext: ${e.length} B`);
}
console.log("SMOKE PASS");
