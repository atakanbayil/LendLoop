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
const workflow = JSON.parse(readFileSync(join(process.cwd(), "n8n", "wf1-request-notify.json"), "utf8")) as {
  nodes: Array<{ name: string; parameters: { jsCode?: string } }>;
};
const code = workflow.nodes.find((node) => node.name === "Verify")!.parameters.jsCode!;

describe("WF1 Verify node: the 300 s window (replay)", () => {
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

// scripts/wf1-verify.mjs is a copy of WF1's Verify node so the check can be
// unit-tested and read outside n8n. The node is what runs; the copy must
// decide every input the same way, or the tests above prove the wrong code.
describe("wf1-verify.mjs and the Verify node decide every input the same way", () => {
  const sign = (raw: string) => createHmac("sha256", "vector-secret-out").update(raw).digest("hex");
  const event = (fields: Record<string, unknown> = {}) =>
    JSON.stringify({ ts: Date.now(), eventId: "evt-1", type: "request.approved", to: "a@example.test", toolName: "Drill", ...fields });
  const fresh = event();
  const cases: Array<[string, string, string | undefined, unknown]> = [
    ["valid", fresh, `sha256=${sign(fresh)}`, sign(fresh)],
    ["signature in upper case", fresh, `sha256=${sign(fresh).toUpperCase()}`, sign(fresh)],
    ["expected digest in upper case", fresh, `sha256=${sign(fresh)}`, sign(fresh).toUpperCase()],
    ["one hex digit changed", fresh, `sha256=${sign(fresh).slice(0, -1)}${sign(fresh).endsWith("a") ? "b" : "a"}`, sign(fresh)],
    ["short signature", fresh, "sha256=abcd", sign(fresh)],
    ["no sha256= prefix", fresh, sign(fresh), sign(fresh)],
    ["no signature header", fresh, undefined, sign(fresh)],
    ["no expected digest", fresh, `sha256=${sign(fresh)}`, undefined],
    ["body is not JSON", "not json", `sha256=${sign("not json")}`, sign("not json")],
    ["eventId missing", event({ eventId: "" }), `sha256=${sign(event({ eventId: "" }))}`, sign(event({ eventId: "" }))],
    ["ts 299 s old", event({ ts: Date.now() - 299_000 }), "", ""],
    ["ts 350 s old", event({ ts: Date.now() - 350_000 }), "", ""],
    ["ts 350 s ahead", event({ ts: Date.now() + 350_000 }), "", ""],
  ];
  for (const row of cases) {
    // Rows with an empty signature are signed now, after their body exists.
    if (row[2] === "") {
      row[2] = `sha256=${sign(row[1])}`;
      row[3] = sign(row[1]);
    }
  }
  const node = new Function("$json", code) as (input: unknown) => { json: { valid: boolean } };
  const outcome = (run: () => { valid: boolean }) => {
    try {
      return run().valid ? "valid" : "invalid";
    } catch {
      return "throws";
    }
  };

  test.each(cases)("%s", (_name, raw, sig, expected) => {
    const fromNode = outcome(() => node({ raw, sig, expected }).json);
    const fromScript = outcome(() => verifyWf1(raw, sig, expected as string));
    expect({ script: fromScript }).toEqual({ script: fromNode });
  });
});
