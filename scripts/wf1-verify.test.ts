import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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

// Runs WF1's own Verify node code, as stored in the workflow JSON.
describe("WF1 Verify node: the 300 s window (replay)", () => {
  const workflow = JSON.parse(readFileSync(join(process.cwd(), "n8n", "wf1-request-notify.json"), "utf8")) as {
    nodes: Array<{ name: string; parameters: { jsCode?: string } }>;
  };
  const code = workflow.nodes.find((node) => node.name === "Verify")!.parameters.jsCode!;
  const verify = (ts: number) => {
    const raw = JSON.stringify({ ts, eventId: "evt-1", type: "request.approved", to: "a@example.test", toolName: "Drill" });
    const expected = createHmac("sha256", "vector-secret-out").update(raw).digest("hex");
    return new Function("$json", code)({ raw, sig: `sha256=${expected}`, expected }) as { json: { valid: boolean } };
  };

  test("a correctly signed event is accepted while fresh and refused when 10 minutes old", () => {
    expect(verify(Date.now()).json.valid).toBe(true);
    expect(verify(Date.now() - 10 * 60 * 1000).json.valid).toBe(false);
  });
});
