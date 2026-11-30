import { describe, expect, it } from "vitest";
import { validateRelayRequest } from "./handler";

const A = "0x" + "1".repeat(40);
const sig = "0x" + "ab".repeat(100);

describe("relay request validation", () => {
  it("rejects functions outside the allowlist", () => {
    for (const fn of ["transfer", "approve", "status", "kemKeyOf", "", "constructor", "__proto__"]) {
      expect(validateRelayRequest({ fn, args: [] }).ok).toBe(false);
    }
    expect(validateRelayRequest(null).ok).toBe(false);
    expect(validateRelayRequest({ args: [] }).ok).toBe(false);
  });
  it("accepts well-formed calls and decodes numbers to bigint", () => {
    const r = validateRelayRequest({ fn: "castBallot", args: ["5", A, "0x0102", ["0x01", "0x02", "0x03"], sig] });
    expect(r.ok && r.args[0]).toBe(5n);
    expect(validateRelayRequest({ fn: "registerKemKey", args: [A, "0x" + "00".repeat(1568), sig] }).ok).toBe(true);
    expect(validateRelayRequest({ fn: "postTally", args: ["1", A, ["1", "2"], "0", sig] }).ok).toBe(true);
    expect(validateRelayRequest({ fn: "postReshares", args: ["1", A, "0x00", sig] }).ok).toBe(true);
    expect(validateRelayRequest({ fn: "createPoll", args: [A, "Q?", ["a", "b"], "100", "600", [A, A, A], [], sig] }).ok).toBe(true);
  });
  it("rejects wrong arity, bad addresses, bad hex, oversize and negative numbers", () => {
    expect(validateRelayRequest({ fn: "castBallot", args: ["5", A] }).ok).toBe(false);
    expect(validateRelayRequest({ fn: "registerKemKey", args: ["0x12", "0x00", sig] }).ok).toBe(false);
    expect(validateRelayRequest({ fn: "registerKemKey", args: [A, "0xzz", sig] }).ok).toBe(false);
    expect(validateRelayRequest({ fn: "registerKemKey", args: [A, "0x" + "00".repeat(1569), sig] }).ok).toBe(false);
    expect(validateRelayRequest({ fn: "postTally", args: ["-1", A, ["1"], "0", sig] }).ok).toBe(false);
    expect(validateRelayRequest({ fn: "castBallot", args: ["1", A, "0x00", ["0x01", "0x02"], sig] }).ok).toBe(false);
    expect(validateRelayRequest({ fn: "createPoll", args: [A, "Q", ["only"], "1", "1", [A, A, A], [], sig] }).ok).toBe(false);
  });
});
