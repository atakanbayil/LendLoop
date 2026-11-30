// @vitest-environment node
// The setup scripts that replaced the README shell one-liners.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { plan, SECRETS } from "./convex-secrets.mjs";
import { credentials, WORKFLOWS } from "./n8n-import.mjs";
import { hostValues, renderEnv, tunnelHost } from "./n8n-env.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const example = readFileSync(join(root, "n8n", ".env.example"), "utf8");

describe("scripts/n8n-env.mjs", () => {
  test("--local writes localhost values and a 32-byte key", () => {
    const out = join(mkdtempSync(join(tmpdir(), "n8n-env-")), ".env");
    execFileSync(process.execPath, [join(root, "scripts", "n8n-env.mjs"), "--local", "--out", out]);
    const env = readFileSync(out, "utf8");
    expect(env).toMatch(/^N8N_HOST=localhost$/m);
    expect(env).toMatch(/^N8N_WEBHOOK_URL=http:\/\/localhost:5678\/$/m);
    expect(env).toMatch(/^N8N_PROXY_HOPS=0$/m);
    expect(env).toMatch(/^N8N_ENCRYPTION_KEY=[0-9a-f]{64}$/m);
  });

  test("a second run keeps the encryption key and changes the host", () => {
    const out = join(mkdtempSync(join(tmpdir(), "n8n-env-")), ".env");
    writeFileSync(out, renderEnv(example, hostValues("localhost")));
    const key = /^N8N_ENCRYPTION_KEY=(\S+)$/m.exec(readFileSync(out, "utf8"))?.[1];
    execFileSync(process.execPath, [join(root, "scripts", "n8n-env.mjs"), "--host", "abc-def.trycloudflare.com", "--out", out]);
    const env = readFileSync(out, "utf8");
    expect(env).toContain(`N8N_ENCRYPTION_KEY=${key}`);
    expect(env).toMatch(/^N8N_WEBHOOK_URL=https:\/\/abc-def\.trycloudflare\.com\/$/m);
    expect(env).toMatch(/^N8N_PROXY_HOPS=1$/m);
  });

  test("every other line of the example is kept", () => {
    const rendered = renderEnv(example, hostValues("localhost"));
    expect(rendered.split("\n").length).toBe(example.split("\n").length);
    expect(rendered).toContain("GENERIC_TIMEZONE=Europe/Istanbul");
  });

  test("reads the host from the tunnel logs and refuses anything that is not a host", () => {
    expect(tunnelHost("INF |  https://quiet-river-12.trycloudflare.com  |")).toBe("quiet-river-12.trycloudflare.com");
    expect(tunnelHost("starting")).toBeNull();
    expect(() => hostValues("evil.com/; rm -rf")).toThrow();
  });
});

describe("scripts/convex-secrets.mjs", () => {
  test("sets only the missing names and never overwrites without --rotate", () => {
    const set = plan(new Set(["HMAC_SECRET_OUT", "APP_TIMEZONE"]), false);
    expect(Object.keys(set).sort()).toEqual(["HMAC_SECRET_IN", "MOCK_INBOX_TOKEN", "NOTIFIER_IDEMPOTENT"]);
    expect(set.HMAC_SECRET_IN).toMatch(/^[0-9a-f]{64}$/);
  });

  test("--rotate renews every secret and keeps the old inbound one valid", () => {
    const set = plan(new Set([...SECRETS, "APP_TIMEZONE", "NOTIFIER_IDEMPOTENT"]), true, "old-in");
    expect(Object.keys(set).sort()).toEqual([...SECRETS, "HMAC_SECRET_IN_PREVIOUS"].sort());
    expect(set.HMAC_SECRET_IN_PREVIOUS).toBe("old-in");
  });
});

describe("scripts/n8n-import.mjs", () => {
  test("builds the three credentials the workflows name", () => {
    const creds = credentials({ out: "o", inbound: "i", notifierToken: "t" });
    expect(creds.map((c) => c.name)).toEqual(["LendLoop HMAC out", "LendLoop HMAC in", "LendLoop notifier"]);
    expect(creds[2].data).toEqual({ name: "Authorization", value: "Bearer t" });
    for (const name of WORKFLOWS) {
      const workflow = readFileSync(join(root, "n8n", `${name}.json`), "utf8");
      const used = [...workflow.matchAll(/"name":\s*"(LendLoop [^"]+)"/g)].map((m) => m[1]);
      for (const credential of used.filter((n) => /HMAC|notifier/.test(n))) {
        expect(creds.map((c) => c.name)).toContain(credential);
      }
    }
  });
});
