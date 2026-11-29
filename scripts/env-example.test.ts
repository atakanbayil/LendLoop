// @vitest-environment node
// Every variable the app, Convex or n8n reads is listed in an .env.example with a
// one-line description directly above it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Read by SDKs or the Convex CLI rather than by `process.env.X` in our code.
const IMPLICIT = ["CONVEX_DEPLOYMENT", "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "CLERK_SECRET_KEY"];

function entries(file: string) {
  const lines = readFileSync(join(root, file), "utf8").split("\n");
  return lines.flatMap((line, index) => {
    const match = /^#?\s*([A-Z][A-Z0-9_]*)=/.exec(line);
    if (!match) return [];
    const above = lines[index - 1] ?? "";
    const described = /^#\s+\S/.test(above) && !/^#?\s*[A-Z][A-Z0-9_]*=/.test(above);
    return [{ name: match[1], described }];
  });
}

function readByCode(): string[] {
  const out = execFileSync(
    "git",
    ["grep", "-ohE", "process\\.env\\.[A-Z0-9_]+", "--", "convex", "app", "lib", "components", "proxy.ts", "next.config.ts", ":!*.test.ts"],
    { cwd: root, encoding: "utf8" },
  );
  return [...new Set(out.split("\n").filter(Boolean).map((hit) => hit.replace("process.env.", "")))];
}

describe(".env.example files", () => {
  test("every variable the app and Convex read is listed", () => {
    const listed = entries(".env.example").map((entry) => entry.name);
    for (const name of [...readByCode(), ...IMPLICIT]) expect({ name, listed: listed.includes(name) }).toEqual({ name, listed: true });
  });

  test("every listed variable has a description line above it", () => {
    for (const file of [".env.example", "n8n/.env.example"]) {
      for (const entry of entries(file)) expect({ file, ...entry }).toEqual({ file, name: entry.name, described: true });
    }
  });
});
