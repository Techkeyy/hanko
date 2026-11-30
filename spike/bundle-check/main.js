import { generateSealKeys, recipientOf, seal, open } from "@qorechain/qoreseal";
import { fetchKemKey } from "@qorechain/qoreseal/network";
import { split, combine } from "shamir-secret-sharing";
const k = generateSealKeys();
const env = seal({ chainId: "qorechain-diana", purpose: "t", recipients: [recipientOf(k)], plaintext: new Uint8Array(32), aad: new Uint8Array([1]) });
document.body.textContent = String(open({ chainId: "qorechain-diana", purpose: "t", envelope: env, keys: k, aad: new Uint8Array([1]) }).length) + typeof fetchKemKey + typeof split + typeof combine;
