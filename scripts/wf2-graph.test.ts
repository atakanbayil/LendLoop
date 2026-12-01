// @vitest-environment node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

type Workflow = {
  nodes: Array<{
    name: string;
    type: string;
    typeVersion?: number;
    parameters?: { jsCode?: string };
    credentials?: { crypto?: { name?: string } };
    settings?: { errorWorkflow?: string };
  }>;
  connections: Record<string, { main?: Array<Array<{ node: string }> | null> }>;
  settings?: { errorWorkflow?: string };
};

function load(name: string): Workflow {
  return JSON.parse(readFileSync(join(root, "n8n", name), "utf8")) as Workflow;
}

function targets(workflow: Workflow, node: string, output = 0): string[] {
  return (workflow.connections[node]?.main?.[output] ?? []).map((edge) => edge.node);
}

/** The one error workflow id an export may name: WF0's fixed id (scripts/n8n-import.mjs). */
const WF0_ID = "llWf0ErrorHndlr1";

function assertCrypto(workflow: Workflow) {
  // Only WF0's fixed id: an id from one n8n install means nothing in another.
  expect([undefined, WF0_ID]).toContain(workflow.settings?.errorWorkflow);
  for (const node of workflow.nodes) {
    expect(node.settings?.errorWorkflow).toBeUndefined();
    if (node.type !== "n8n-nodes-base.crypto") continue;
    expect(node.typeVersion).toBe(2);
    expect(node.credentials?.crypto?.name).toBeTruthy();
  }
}

describe("n8n graphs", () => {
  test("WF2 edges, crypto credentials, and no error workflow but WF0", () => {
    const workflow = load("wf2-overdue.json");
    expect(targets(workflow, "Claim")).toContain("IF claimed");
    expect(targets(workflow, "IF claimed", 1)).toContain("Set Outcome");
    expect(targets(workflow, "Set Outcome")).toContain("Loop Over Items");
    expect(targets(workflow, "IF claimed", 0)).toContain("Send reminder");
    expect(targets(workflow, "Send reminder", 0)).toContain("Ack body");
    expect(targets(workflow, "Send reminder", 1).some((name) => name.startsWith("Ack body"))).toBe(
      true,
    );
    expect(targets(workflow, "Ack")).toContain("Set Result");
    expect(targets(workflow, "Set Result")).toContain("Loop Over Items");
    // ADR-21: a run pages through `due` until it is done, then finishes once.
    expect(targets(workflow, "IF empty", 0)).toEqual(["Page done"]);
    expect(targets(workflow, "Loop Over Items", 0)).toEqual(["Page done"]);
    expect(targets(workflow, "Page done")).toEqual(["Next page?"]);
    expect(targets(workflow, "Next page?", 0)).toEqual(["Due body"]);
    expect(targets(workflow, "Next page?", 1)).toEqual(["Finish body"]);
    const node = (name: string) => workflow.nodes.find((n) => n.name === name);
    expect(node("Due body")?.parameters?.jsCode).toMatch(/body\.cursor = next\.cursor/);
    expect(node("Page done")?.parameters?.jsCode).toMatch(/const MAX_ROUNDS = \d+;/);
    expect(JSON.stringify(node("Loop Over Items")?.parameters)).toContain("reset");
    expect(targets(workflow, "Finish")).toContain("IF problems");
    expect(targets(workflow, "IF problems")).toContain("Stop And Error");
    const finish = workflow.nodes.find((node) => node.name === "Finish body");
    expect(finish?.parameters?.jsCode).toContain("?? 0");
    assertCrypto(workflow);
  });

  test("WF1 and WF0 use Crypto v2 credentials and no error workflow but WF0", () => {
    assertCrypto(load("wf1-request-notify.json"));
    assertCrypto(load("wf0-error.json"));
  });

  test("WF1 answers 500 when the subject is empty", () => {
    const workflow = load("wf1-request-notify.json");
    const next = targets(workflow, "IF subject empty", 0);
    expect(next.length).toBeGreaterThan(0);
    const respond = workflow.nodes.find((node) => next.includes(node.name));
    expect(respond?.type).toBe("n8n-nodes-base.respondToWebhook");
  });
});

// Runs WF2's own Code nodes, as stored, with the n8n globals they read.
function codeOf(workflow: Workflow, name: string): string {
  const code = workflow.nodes.find((node) => node.name === name)?.parameters?.jsCode;
  if (!code) throw new Error(`${name} has no code`);
  return code;
}

describe("WF2 at its page limit (ADR-21)", () => {
  const workflow = load("wf2-overdue.json");
  const pageDone = (round: number, isDone: boolean) => {
    const totals = { due: 100 * (round - 1), sent: 100 * (round - 1), failed: 0, uncertain: 0, skipped: 0 };
    const rows = Array.from({ length: 100 }, () => ({ json: { empty: false, outcome: "sent" } }));
    const nodes: Record<string, unknown> = {
      Due: { isDone, cursor: isDone ? "" : "next-cursor", today: "2026-12-06" },
      "Due body": { runId: "run-1", round, totals },
    };
    const $ = (name: string) => ({ first: () => ({ json: nodes[name] }) });
    const $input = { all: () => rows };
    return new Function("$", "$input", codeOf(workflow, "Page done"))($, $input) as Array<{ json: Record<string, unknown> }>;
  };

  test("below the limit another page follows", () => {
    const [out] = pageDone(29, false);
    expect(out.json).toMatchObject({ more: true, next: { round: 29, cursor: "next-cursor" } });
  });

  test("at page 30 with more left, the run finishes with hasMore, sends it to Convex, and fails into WF0", () => {
    const [out] = pageDone(30, false);
    expect(out.json).toMatchObject({ more: false, hasMore: true, due: 3000, sent: 3000 });
    const finish = new Function("$json", codeOf(workflow, "Finish body"))(out.json) as { json: { bodyString: string } };
    expect(JSON.parse(finish.json.bodyString)).toMatchObject({ hasMore: true, due: 3000 });
    const problems = workflow.nodes.find((node) => node.name === "IF problems") as unknown as {
      parameters: { conditions: { conditions: Array<{ leftValue: string }> } };
    };
    expect(problems.parameters.conditions.conditions[0].leftValue).toContain("hasMore === true");
    expect(targets(workflow, "IF problems", 0)).toEqual(["Stop And Error"]);
  });

  test("the limit is 30 pages of 100, 3000 reminders a run", () => {
    expect(codeOf(workflow, "Page done")).toMatch(/const MAX_ROUNDS = 30;/);
  });
});
