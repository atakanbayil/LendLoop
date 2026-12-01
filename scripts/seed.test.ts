// @vitest-environment node
// scripts/seed.py calls Convex functions by name, so a changed signature only
// shows when the seed runs. This runs the seed's own listing helper in Python
// against a fake `npx convex run` and checks the arguments it sends.
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const probe = `
import json, sys
sys.path.insert(0, "scripts")
import seed
calls = []
pages = [
    {"page": [{"_id": "t1", "name": "Drill"}], "isDone": False, "continueCursor": "c1"},
    {"page": [{"_id": "t2", "name": "Saw", "image": {"url": "u"}}], "isDone": True, "continueCursor": "c2"},
]
def fake(*args):
    calls.append(list(args))
    return pages[len(calls) - 1]
seed.convex_json = fake
tools = seed.list_mine('{"subject":"user_1"}', "2026-12-01")
print(json.dumps({"tools": tools, "calls": calls}))
`;

describe("scripts/seed.py", () => {
  test("lists a user's tools through every page of tools:mine, with today and paginationOpts", () => {
    const out = JSON.parse(execFileSync("python3", ["-c", probe], { cwd: root, encoding: "utf8" })) as {
      tools: Array<{ _id: string }>;
      calls: string[][];
    };
    expect(out.tools.map((tool) => tool._id)).toEqual(["t1", "t2"]);
    expect(out.calls.map((call) => call.slice(0, 4))).toEqual([
      ["run", "--identity", '{"subject":"user_1"}', "tools:mine"],
      ["run", "--identity", '{"subject":"user_1"}', "tools:mine"],
    ]);
    expect(out.calls.map((call) => JSON.parse(call[4]))).toEqual([
      { today: "2026-12-01", paginationOpts: { numItems: 100, cursor: null } },
      { today: "2026-12-01", paginationOpts: { numItems: 100, cursor: "c1" } },
    ]);
  });
});
