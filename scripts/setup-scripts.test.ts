// @vitest-environment node
// The setup scripts that replaced the README shell one-liners.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { plan, SECRETS } from "./convex-secrets.mjs";
import { configure, configValues, credentials, publishOrder, withTimezone, WORKFLOW_IDS, WORKFLOWS } from "./n8n-import.mjs";
import { COMPOSE_PROJECT, hostValues, renderEnv, tunnelHost, tunnelLogsCommand, wf1Url } from "./n8n-env.mjs";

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
    expect(() => hostValues("evil.com/; rm -rf")).toThrow();
  });

  test("prints the N8N_WF1_URL that README step 8 sets: 127.0.0.1 locally, the tunnel host otherwise", () => {
    expect(wf1Url("localhost")).toBe("http://127.0.0.1:5678/webhook/lendloop-events");
    expect(wf1Url("quiet-river-12.trycloudflare.com")).toBe("https://quiet-river-12.trycloudflare.com/webhook/lendloop-events");
  });

  test("stops instead of guessing when the tunnel logs hold no URL or more than one", () => {
    expect(() => tunnelHost("starting")).toThrow(/No trycloudflare URL/);
    const restarted = "https://old-river-1.trycloudflare.com\n…\nhttps://new-river-2.trycloudflare.com";
    expect(() => tunnelHost(restarted)).toThrow(/old-river-1.*new-river-2/s);
    expect(tunnelHost("https://same-1.trycloudflare.com https://same-1.trycloudflare.com")).toBe("same-1.trycloudflare.com");
  });

  test("reads the logs of this project's tunnel, named explicitly, not whichever project the folder name gives", () => {
    expect(COMPOSE_PROJECT).toBe("lendloop");
    const args = tunnelLogsCommand();
    expect(args.slice(0, 3)).toEqual(["compose", "-p", "lendloop"]);
    expect(args.slice(-2)).toEqual(["logs", "tunnel"]);
  });
});

describe("scripts/convex-secrets.mjs", () => {
  test("sets only the missing names and never overwrites without --rotate", () => {
    const set = plan(new Set(["HMAC_SECRET_OUT", "APP_TIMEZONE"]), false);
    expect(Object.keys(set).sort()).toEqual(["HMAC_SECRET_IN", "MOCK_INBOX_TOKEN"]);
    expect(set.HMAC_SECRET_IN).toMatch(/^[0-9a-f]{64}$/);
  });

  test("--rotate renews every secret and keeps the old inbound one valid", () => {
    const set = plan(new Set([...SECRETS, "APP_TIMEZONE"]), true, "old-in");
    expect(Object.keys(set).sort()).toEqual([...SECRETS, "HMAC_SECRET_IN_PREVIOUS"].sort());
    expect(set.HMAC_SECRET_IN_PREVIOUS).toBe("old-in");
  });
});

describe("scripts/n8n-import.mjs", () => {
  const workflow = (name: string) => JSON.parse(readFileSync(join(root, "n8n", `${name}.json`), "utf8"));
  const config = (wf: { nodes: Array<{ name: string; parameters: { assignments?: { assignments: Array<{ name: string; value: string }> } } }> }) =>
    Object.fromEntries(wf.nodes.find((node) => node.name === "Set Config")!.parameters.assignments!.assignments.map((a) => [a.name, a.value]));

  test("--local fills every Config node with the local Convex and mock inbox URLs", () => {
    const values = configValues(["--local"], {});
    expect(values).toEqual({ convexSite: "http://host.docker.internal:3211", notifyUrl: "http://host.docker.internal:3211/mock-inbox" });
    expect(config(configure(workflow("wf0-error"), values))).toMatchObject({ notifyUrl: "http://host.docker.internal:3211/mock-inbox", opsAddress: "ops@example.test" });
    expect(config(configure(workflow("wf1-request-notify"), values))).toMatchObject({ notifyUrl: "http://host.docker.internal:3211/mock-inbox" });
    expect(config(configure(workflow("wf2-overdue"), values))).toMatchObject({
      convexSite: "http://host.docker.internal:3211",
      notifyUrl: "http://host.docker.internal:3211/mock-inbox",
    });
  });

  test("--convex-site takes a cloud deployment's site URL; a Resend key sends to Resend; nothing leaves the placeholders", () => {
    expect(configValues(["--convex-site", "https://happy-otter-1.convex.site"], {})).toEqual({
      convexSite: "https://happy-otter-1.convex.site",
      notifyUrl: "https://happy-otter-1.convex.site/mock-inbox",
    });
    expect(configValues(["--local"], { RESEND_API_KEY: "re_x" })?.notifyUrl).toBe("https://api.resend.com/emails");
    expect(() => configValues(["--convex-site", "http://evil.test"], {})).toThrow();
    expect(configValues([], {})).toBeNull();
  });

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

  test("each exported workflow has a fixed id, so a re-import overwrites instead of adding a copy", () => {
    expect(WORKFLOWS.map((name) => workflow(name).id)).toEqual(WORKFLOWS.map((name) => WORKFLOW_IDS[name]));
    expect(new Set(Object.values(WORKFLOW_IDS)).size).toBe(3);
    // n8n ids are 16 characters, like the credential ids.
    for (const id of Object.values(WORKFLOW_IDS)) expect(id).toMatch(/^[A-Za-z0-9]{16}$/);
  });

  test("WF1 and WF2 name WF0 as their error workflow in the export itself", () => {
    expect(workflow("wf1-request-notify").settings.errorWorkflow).toBe(WORKFLOW_IDS["wf0-error"]);
    expect(workflow("wf2-overdue").settings.errorWorkflow).toBe(WORKFLOW_IDS["wf0-error"]);
    expect(workflow("wf0-error").settings.errorWorkflow).toBeUndefined();
  });

  test("WF2's schedule timezone is the Convex APP_TIMEZONE, set on import; an invalid zone is refused", () => {
    const wf2 = workflow("wf2-overdue");
    expect(withTimezone(wf2, "America/New_York").settings.timezone).toBe("America/New_York");
    expect(wf2.settings.timezone).toBe("Europe/Istanbul"); // the file is not changed
    expect(withTimezone(workflow("wf1-request-notify"), "America/New_York").settings.timezone).toBeUndefined();
    expect(() => withTimezone(wf2, "Mars/Olympus")).toThrow(/APP_TIMEZONE/);
    expect(() => withTimezone(wf2, "")).toThrow(/APP_TIMEZONE/);
  });

  test("workflows are published error handler first, so WF1 and WF2 never run without it", () => {
    expect(publishOrder()).toEqual([WORKFLOW_IDS["wf0-error"], WORKFLOW_IDS["wf1-request-notify"], WORKFLOW_IDS["wf2-overdue"]]);
  });
});
