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
