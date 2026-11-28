import { createHmac } from "node:crypto";
import { describe, expect, test } from "vitest";
import { verifyWf1 } from "../scripts/wf1-verify.mjs";

describe("wf1 verifier", () => {
  test("T-LIVE-2-unit a bad signature is unauthorized and does not throw", () => {
    const raw = JSON.stringify({
      ts: Date.now(),
      eventId: "evt-1",
      type: "request.approved",
      to: "mehmet@example.test",
      toolName: "Bosch drill",
    });
    const expected = createHmac("sha256", "vector-secret-out").update(raw).digest("hex");
    expect(verifyWf1(raw, "sha256=abcd", expected).valid).toBe(false);
    expect(verifyWf1(raw, `sha256=${expected}`, expected).valid).toBe(true);
    const flipped = `${expected.slice(0, -1)}${expected.endsWith("a") ? "b" : "a"}`;
    expect(verifyWf1(raw, `sha256=${flipped}`, expected).valid).toBe(false);
  });
});
