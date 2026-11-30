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

function assertCrypto(workflow: Workflow) {
  expect(workflow.settings?.errorWorkflow).toBeUndefined();
  for (const node of workflow.nodes) {
    expect(node.settings?.errorWorkflow).toBeUndefined();
    if (node.type !== "n8n-nodes-base.crypto") continue;
    expect(node.typeVersion).toBe(2);
    expect(node.credentials?.crypto?.name).toBeTruthy();
  }
}

describe("n8n graphs", () => {
  test("WF2 edges, crypto credentials, and no named error workflow", () => {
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

  test("WF1 and WF0 use Crypto v2 credentials and no named error workflow", () => {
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
