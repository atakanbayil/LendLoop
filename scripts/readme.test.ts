// @vitest-environment node
// The README describes only what the repository contains.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const readme = readFileSync(join(root, "README.md"), "utf8");

describe("README", () => {
  test("has a security and data-minimisation summary that links SECURITY.md", () => {
    const section = /^## Security and data minimisation\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(readme);
    expect(section).not.toBeNull();
    expect(section?.[1]).toContain("(docs/SECURITY.md)");
  });

  test("is English only", () => {
    expect(readme.match(/[ğĞüÜşŞıİöÖçÇ]/g) ?? []).toEqual([]);
  });

  test("every relative link points to a file in the repository", () => {
    const links = [...readme.matchAll(/\]\(([^)#\s]+)\)/g)].map((m) => m[1]).filter((href) => !/^[a-z]+:/.test(href));
    for (const href of links) expect({ href, exists: existsSync(join(root, href)) }).toEqual({ href, exists: true });
  });

  test("every npm script it names exists", () => {
    const scripts = Object.keys((JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts);
    for (const [, name] of readme.matchAll(/npm run ([\w:-]+)/g)) expect({ name, exists: scripts.includes(name) }).toEqual({ name, exists: true });
  });
});

describe("README environment variables", () => {
  const section = /^## Environment variables\n([\s\S]*?)(?=^## )/m.exec(readme)?.[1] ?? "";
  const names = (file: string) =>
    [...readFileSync(join(root, file), "utf8").matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]);

  test.each([".env.example", "n8n/.env.example"])("the table names every variable in %s", (file) => {
    for (const name of names(file)) expect({ name, inTable: section.includes(`\`${name}\``) }).toEqual({ name, inTable: true });
  });
});

describe("README setup steps", () => {
  const section = (title: string) => new RegExp(`^## ${title}\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, "m").exec(readme)?.[1] ?? "";
  const quick = section("Quick start");
  const cloud = section("Optional: Convex in the cloud");
  const trouble = section("Troubleshooting");
  const steps = quick.split(/^(?=\d+\. \*\*)/m).slice(1);
  // Each marker must appear after the previous one; returns the first that doesn't.
  const firstOutOfOrder = (text: string, markers: string[]) => {
    let from = 0;
    for (const marker of markers) {
      const at = text.indexOf(marker, from);
      if (at === -1) return marker;
      from = at + marker.length;
    }
    return null;
  };
  const blocks = [...readme.matchAll(/^ *```(\w+)\n([\s\S]*?)^ *```$/gm)].map((m) => ({ lang: m[1], body: m[2] }));

  test("uses no platform-specific shell one-liners", () => {
    for (const pattern of [/sed -i/, /openssl /, /\bawk\b/, /pbcopy/]) {
      expect({ pattern: String(pattern), found: pattern.test(readme) }).toEqual({ pattern: String(pattern), found: false });
    }
  });

  test("every node script it runs exists", () => {
    for (const [, path] of readme.matchAll(/node (scripts\/[\w.-]+\.mjs)/g)) {
      expect({ path, exists: existsSync(join(root, path)) }).toEqual({ path, exists: true });
    }
  });

  // zsh reads an unquoted # after a command as an argument, and the app's run
  // button runs a block as one command: one command per block, no comments.
  test("every shell block is one command with no # comment", () => {
    const shell = blocks.filter((block) => block.lang === "bash");
    expect(shell.length).toBeGreaterThan(20);
    for (const { body } of shell) {
      const lines = body.split("\n").map((line) => line.trim()).filter(Boolean);
      expect({ body, lines: lines.length, comment: lines.some((line) => /(^|\s)#/.test(line)) }).toEqual({ body, lines: 1, comment: false });
    }
  });

  test("every Quick start step but the demo has a copyable block and a Check line", () => {
    expect(steps.length).toBe(14);
    for (const step of steps.slice(0, -1)) {
      const title = /\*\*(.+?)\*\*/.exec(step)?.[1];
      expect({ title, block: /^ *```(bash|json|text)$/m.test(step), check: /^ *Check: \S/m.test(step) }).toEqual({ title, block: true, check: true });
    }
  });

  test("the Quick start is the local path, in order", () => {
    const order = [
      "node --version",
      "npm ci",
      "Integrations → Convex",
      "Customize session token",
      "cp .env.example .env.local",
      "CONVEX_AGENT_MODE=anonymous npx convex dev",
      "npx convex env set CLERK_JWT_ISSUER_DOMAIN",
      "node scripts/convex-secrets.mjs",
      "node scripts/n8n-env.mjs --local",
      "docker compose -f n8n/docker-compose.yml up -d n8n",
      "npx convex env set N8N_WF1_URL http://127.0.0.1:5678/webhook/lendloop-events",
      "http://localhost:5678",
      "node scripts/n8n-import.mjs --local",
      "Published: LendLoop error handler",
      "npm run dev",
      "users:setRole",
      "npx convex env set ALLOW_TEST_HELPERS true",
      "npm run seed",
      "npx convex env remove ALLOW_TEST_HELPERS",
      "Five-minute demo",
    ];
    expect(firstOutOfOrder(quick, order)).toBeNull();
    expect(quick).not.toContain("npm install");
  });

  test("the local path needs no tunnel and no Clerk webhook; the cloud section has both, in order", () => {
    for (const absent of ["--tunnel", "trycloudflare", "CLERK_WEBHOOK_SECRET", "clerk-webhook"]) {
      expect({ absent, found: quick.includes(absent) }).toEqual({ absent, found: false });
    }
    const order = ["npx convex dev", "logs tunnel", "n8n-env.mjs --tunnel", "--force-recreate n8n", "N8N_WF1_URL", "--convex-site", "/clerk-webhook", "CLERK_WEBHOOK_SECRET"];
    expect(firstOutOfOrder(cloud, order)).toBeNull();
  });

  test("never suggests switching n8n's secure cookie off", () => {
    expect(readme).not.toMatch(/N8N_SECURE_COOKIE/);
  });

  test("ends with a Troubleshooting table that covers the known failures", () => {
    expect(readme.trimEnd().endsWith(trouble.trimEnd())).toBe(true);
    expect(trouble).toContain("| Symptom | Likely cause | What to do |");
    for (const symptom of [
      "secure cookie", "Cannot publish workflow", "first push", "lsof -nP", "keeps restarting", "No notification arrives",
      "NOT_FOUND", "`npm run seed` refuses", "Loading…", "another compose project", "new URL", "Python 3 is missing",
    ]) {
      expect({ symptom, covered: trouble.toLowerCase().includes(symptom.toLowerCase()) }).toEqual({ symptom, covered: true });
    }
  });
});

describe("docs links", () => {
  test("every relative link in docs/ and scripts/live/README.md points to a file", () => {
    const docs = ["docs/ARCHITECTURE.md", "docs/DECISIONS.md", "docs/INVARIANTS.md", "docs/PRODUCTION.md", "docs/SECURITY.md", "scripts/live/README.md"];
    for (const doc of docs) {
      const text = readFileSync(join(root, doc), "utf8");
      for (const [, href] of text.matchAll(/\]\(([^)#\s]+)\)/g)) {
        if (/^[a-z]+:/.test(href)) continue;
        const target = join(root, dirname(doc), href);
        expect({ doc, href, exists: existsSync(target) }).toEqual({ doc, href, exists: true });
      }
    }
  });
});
