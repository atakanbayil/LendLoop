// @vitest-environment node
// One retry owner per flow (decision 2026-11-28):
// WF1 retries live in Convex (workpool, 4 attempts, 1 s → 2 s → 4 s), so n8n sends once.
// WF2 sends from n8n, so its HTTP nodes retry (3 attempts, 2 s apart), always with the same key.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

type Node = {
  name: string;
  type: string;
  retryOnFail?: boolean;
  maxTries?: number;
  waitBetweenTries?: number;
};

function nodes(file: string): Node[] {
  return (JSON.parse(readFileSync(join(root, "n8n", file), "utf8")) as { nodes: Node[] }).nodes;
}

describe("retry ownership", () => {
  test("WF1 makes a single attempt on every HTTP node; Convex owns the retries", () => {
    const http = nodes("wf1-request-notify.json").filter((node) => node.type === "n8n-nodes-base.httpRequest");
    expect(http.length).toBeGreaterThan(0);
    for (const node of http) {
      expect({ node: node.name, retryOnFail: node.retryOnFail ?? false }).toEqual({
        node: node.name,
        retryOnFail: false,
      });
    }
  });

  test("Convex WF1 delivery: 4 attempts, backoff 1 s doubling", () => {
    const source = readFileSync(join(root, "convex", "outbox.ts"), "utf8");
    expect(source).toMatch(/maxAttempts:\s*4/);
    expect(source).toMatch(/initialBackoffMs:\s*1000/);
    expect(source).toMatch(/base:\s*2/);
  });

  test("WF2 HTTP calls, including the send, retry 3 times, 2 s apart", () => {
    const http = nodes("wf2-overdue.json").filter((node) => node.type === "n8n-nodes-base.httpRequest");
    expect(http.length).toBeGreaterThan(0);
    for (const node of http) {
      expect({ node: node.name, tries: node.maxTries, wait: node.waitBetweenTries }).toEqual({
        node: node.name,
        tries: 3,
        wait: 2000,
      });
    }
  });
});
