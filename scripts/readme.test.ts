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
  const quick = /^## Quick start\n([\s\S]*?)(?=^## )/m.exec(readme)?.[1] ?? "";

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

  // A value may only be asked for after the step that produces it.
  test.each([
    ["npx convex env set", "npx convex dev"],
    ["N8N_WF1_URL", "n8n-env.mjs --tunnel"],
    ["CLERK_WEBHOOK_SECRET", "/clerk-webhook"],
    ["n8n-import.mjs", "convex-secrets.mjs"],
    ["n8n-import.mjs", "docker compose -f n8n/docker-compose.yml up -d"],
    ["users:setRole", "sign up"],
  ])("Quick start asks for %s only after %s", (needs, producedBy) => {
    const produced = quick.indexOf(producedBy);
    const used = quick.indexOf(needs);
    expect({ needs, producedBy, produced: produced >= 0, used: used >= 0 }).toEqual({ needs, producedBy, produced: true, used: true });
    expect({ needs, producedBy, order: used > produced }).toEqual({ needs, producedBy, order: true });
  });

  // A step may only run once the values it needs exist: the first Convex push
  // reads CLERK_JWT_ISSUER_DOMAIN in convex/auth.config.ts (found by running the
  // README in a clean container), so the Clerk step that yields it comes first.
  test.each([["npx convex dev", "Clerk dashboard"]])("Quick start runs %s only after %s", (step, needs) => {
    expect({ step, needs, order: quick.indexOf(step) > quick.indexOf(needs) && quick.indexOf(needs) >= 0 }).toEqual({ step, needs, order: true });
  });

  test("installs with the lockfile", () => {
    expect(quick).toContain("`npm ci`");
    expect(quick).not.toContain("npm install");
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
