// @vitest-environment node
// Documentation drift turns CI red. Every id the code, tests or docs cite
// resolves to one place in the repository:
//   ADR-NN  -> a "## ADR-NN" heading in docs/DECISIONS.md
//   INV-NN  -> a "## INV-NN" heading in docs/INVARIANTS.md
//   S-NN    -> a "## S-NN" heading in docs/INVARIANTS.md
//   T-…     -> a test title (the title is the definition) or a row of the
//              live-case table in scripts/live/README.md; each defined once.
// The analysis documents' ids (D-01, R-1, F-1, T-1, D13) are not used here.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" })
  .split("\n")
  .filter((path) => /\.(ts|tsx|mjs|md|py)$/.test(path) && !path.startsWith("convex/_generated/") && existsSync(join(root, path)))
  // This file names the forbidden ids in order to forbid them.
  .filter((path) => path !== "scripts/docs-ids.test.ts");
const testFiles = files.filter((path) => /\.test\.ts$/.test(path));

function headings(doc: string, prefix: string): Set<string> {
  return new Set([...read(doc).matchAll(new RegExp(`^## (${prefix}-\\d+)\\b`, "gm"))].map((m) => m[1]));
}

/** Literal titles of describe/test/it blocks (template titles are skipped). */
function titlesOf(path: string): string[] {
  const source = read(path);
  return [...source.matchAll(/\b(?:describe|test|it)(?:\.each\([\s\S]*?\))?\(\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\"/g, '"'));
}

function cited(pattern: RegExp): Array<{ id: string; where: string }> {
  return files.flatMap((path) =>
    read(path)
      .split("\n")
      .flatMap((line, index) => [...line.matchAll(pattern)].map((m) => ({ id: m[0], where: `${path}:${index + 1}` }))),
  );
}

const T_ID = /\bT-[A-Z]+-\d+(?:-unit)?\b/g;

describe("ids cited in code, tests and docs", () => {
  test("every ADR-NN has a heading in docs/DECISIONS.md", () => {
    const known = headings("docs/DECISIONS.md", "ADR");
    const missing = cited(/\bADR-\d{2}\b/g).filter((c) => !known.has(c.id));
    expect(missing).toEqual([]);
  });

  test("every INV-NN and S-NN has a heading in docs/INVARIANTS.md", () => {
    const known = new Set([...headings("docs/INVARIANTS.md", "INV"), ...headings("docs/INVARIANTS.md", "S")]);
    const missing = cited(/\b(?:INV|S)-\d{2}\b/g).filter((c) => !known.has(c.id));
    expect(missing).toEqual([]);
  });

  test("no analysis-document id is used (D-01, R-1, F-1, T-1, D13)", () => {
    const analysis = cited(/\b[DRFT]-\d+\b/g);
    // "D13" style only in prose: in code, "FF D8 FF" is a JPEG signature.
    const oldDecision = cited(/\bD\d{1,2}\b/g).filter((c) => /\.md:\d+$/.test(c.where));
    expect([...analysis, ...oldDecision]).toEqual([]);
  });

  test("every T-id is defined once, by a test title or a live-case row, and every cited one resolves", () => {
    const definitions = new Map<string, string[]>();
    const define = (id: string, where: string) => definitions.set(id, [...(definitions.get(id) ?? []), where]);
    for (const path of testFiles) {
      for (const title of titlesOf(path)) for (const [id] of title.matchAll(T_ID)) define(id, `${path}: ${title}`);
    }
    for (const [, id] of read("scripts/live/README.md").matchAll(/^\| (T-[A-Z]+-\d+) \|/gm)) define(id, "scripts/live/README.md");
    const twice = [...definitions].filter(([, where]) => where.length > 1);
    expect(twice).toEqual([]);
    const unresolved = cited(T_ID).filter((c) => !definitions.has(c.id));
    expect(unresolved).toEqual([]);
  });
});

describe("docs/DECISIONS.md", () => {
  test("every record from ADR-14 on says when it was recorded, and whether retrospectively", () => {
    const records = read("docs/DECISIONS.md").split(/^## /m).filter((section) => /^ADR-(\d{2})\b/.test(section) && Number(section.slice(4, 6)) >= 14);
    expect(records.length).toBeGreaterThan(0);
    for (const record of records) {
      const id = record.slice(0, 6);
      expect({ id, dated: /^(Recorded retrospectively on|Recorded on|Decided and recorded on) \d{4}-\d{2}-\d{2}\b/m.test(record) }).toEqual({ id, dated: true });
    }
  });
});

describe("docs/INVARIANTS.md", () => {
  const doc = read("docs/INVARIANTS.md");

  test("every test it names exists, with that exact describe and test title", () => {
    const references = [...doc.matchAll(/`([\w/.-]+\.test\.ts) › ([^`]+)`/g)];
    expect(references.length).toBeGreaterThan(10);
    const broken = references.flatMap(([, path, chain]) => {
      if (!existsSync(join(root, path))) return [`${path}: no such file`];
      const titles = new Set(titlesOf(path));
      return chain.split(" › ").filter((title) => !titles.has(title)).map((title) => `${path}: no title "${title}"`);
    });
    expect(broken).toEqual([]);
  });

  test("every invariant names the code that enforces it and a test that proves it", () => {
    const sections = doc.split(/^## /m).filter((section) => /^INV-\d{2}\b/.test(section));
    expect(sections.length).toBeGreaterThan(0);
    for (const section of sections) {
      const id = section.slice(0, 6);
      expect({ id, enforced: /^Enforced by: .+/m.test(section), proven: /^Proven by: .*`[^`]+\.test\.ts › /m.test(section) }).toEqual({
        id,
        enforced: true,
        proven: true,
      });
    }
  });
});
