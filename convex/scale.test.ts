// ADR-21: no read stops at a fixed number of rows. Lists page, batch jobs drain
// their queue by paging and rescheduling, and existence checks read one row
// from an index. Each case uses one row more than the old limit.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { addDays, appToday } from "./lib/dates";
import { expectCode, seedUser, setup } from "./test.helpers";

type Tester = ReturnType<typeof setup>;

// 100+ rows per case: slow machines (CI, emulated Linux) need more than the 5 s default.
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-06T10:00:00+03:00"));
  // Status changes enqueue WF1 calls; answer them without the network.
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ sent: true }), { status: 200 }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function people(t: Tester) {
  const owner = await seedUser(t, { id: "user_owner", email: "owner@example.test", first: "Ayse", last: "Yilmaz", svixId: "s1" });
  const borrower = await seedUser(t, { id: "user_borrower", email: "borrower@example.test", first: "Bora", last: "Kaya", svixId: "s2" });
  const admin = await seedUser(t, { id: "user_admin", email: "admin@example.test", first: "Ceren", last: "Demir", svixId: "s3" });
  await t.mutation(internal.users.setRole, { email: "admin@example.test", role: "admin" });
  const ids = await t.run(async (ctx) => {
    const byExternal = async (externalId: string) =>
      (await ctx.db.query("users").withIndex("byExternalId", (q) => q.eq("externalId", externalId)).unique())!._id;
    return { ownerId: await byExternal("user_owner"), borrowerId: await byExternal("user_borrower") };
  });
  return { owner, borrower, admin, ...ids };
}

function insertTools(t: Tester, ownerId: Id<"users">, count: number) {
  return t.run(async (ctx) => {
    const ids: Id<"tools">[] = [];
    for (let i = 0; i < count; i += 1) {
      ids.push(await ctx.db.insert("tools", {
        ownerId, name: `Tool ${i}`, category: "other", condition: "good", description: "", active: true, createdAt: Date.now(),
      }));
    }
    return ids;
  });
}

function insertLoans(
  t: Tester,
  rows: Array<{ toolId: Id<"tools">; ownerId: Id<"users">; borrowerId: Id<"users">; startDate: string; endDate: string; status: "requested" | "approved" }>,
) {
  return t.run(async (ctx) => {
    const ids: Id<"loans">[] = [];
    for (const row of rows) ids.push(await ctx.db.insert("loans", { ...row, toolName: "Tool", createdAt: Date.now() }));
    return ids;
  });
}

async function allPages<T>(fetchPage: (cursor: string | null) => Promise<{ page: T[]; isDone: boolean; continueCursor: string }>) {
  const rows: T[] = [];
  let cursor: string | null = null;
  for (let round = 0; round < 20; round += 1) {
    const result = await fetchPage(cursor);
    rows.push(...result.page);
    if (result.isDone) return rows;
    cursor = result.continueCursor;
  }
  throw new Error("pages never ended");
}

function statuses(t: Tester, ids: Id<"loans">[]) {
  return t.run(async (ctx) => Promise.all(ids.map(async (id) => (await ctx.db.get(id))!.status)));
}

function count<T>(values: T[]) {
  const out = new Map<T, number>();
  for (const value of values) out.set(value, (out.get(value) ?? 0) + 1);
  return Object.fromEntries(out);
}

describe("lists page through every row", () => {
  test("201 tools are all reachable on the board, in My listings and on the public page", async () => {
    const t = setup();
    const { owner, borrower, ownerId } = await people(t);
    await insertTools(t, ownerId, 201);
    const today = appToday();
    const opts = (cursor: string | null) => ({ numItems: 50, cursor });
    const board = await allPages((cursor) => borrower.query(api.tools.list, { today, paginationOpts: opts(cursor) }));
    const mine = await allPages((cursor) => owner.query(api.tools.mine, { today, paginationOpts: opts(cursor) }));
    const open = await allPages((cursor) => t.query(api.public.listAvailableTools, { today, paginationOpts: opts(cursor) }));
    expect({ board: board.length, mine: mine.length, open: open.length }).toEqual({ board: 201, mine: 201, open: 201 });
  });

  test("51 failed events are all listed for the admin, and 51 skipped ones read as 50+", async () => {
    const t = setup();
    const { admin, ownerId, borrowerId } = await people(t);
    const [toolId] = await insertTools(t, ownerId, 1);
    const [loanId] = await insertLoans(t, [{ toolId, ownerId, borrowerId, startDate: appToday(), endDate: appToday(), status: "requested" }]);
    await t.run(async (ctx) => {
      for (let i = 0; i < 51; i += 1) {
        for (const status of ["failed", "skipped"] as const) {
          await ctx.db.insert("outbox", {
            eventId: `${status}-${i}`, type: "request.created", loanId, recipientId: ownerId, status, createdAt: i, updatedAt: i,
          });
        }
      }
    });
    const failed = await allPages((cursor) => admin.query(api.admin.failedEvents, { paginationOpts: { numItems: 20, cursor } }));
    expect(failed.length).toBe(51);
    const health = await admin.query(api.admin.automationHealth, { today: appToday() });
    expect(health.skipped).toEqual({ count: 50, more: true });
  });
});

// ADR-24: the server decides the page size. A client asking for a million
// rows gets at most one capped page (100), on the public page too.
describe("the page size is capped on the server", () => {
  test("public, board, My listings and the admin list return at most 100 rows however many are asked for", async () => {
    const t = setup();
    const { owner, borrower, admin, ownerId } = await people(t);
    await insertTools(t, ownerId, 120);
    const today = appToday();
    const huge = { numItems: 1_000_000, cursor: null };
    const pages = {
      public: await t.query(api.public.listAvailableTools, { today, paginationOpts: huge }),
      board: await borrower.query(api.tools.list, { today, paginationOpts: huge }),
      mine: await owner.query(api.tools.mine, { today, paginationOpts: huge }),
      adminUsers: await admin.query(api.admin.listUsers, { paginationOpts: huge }),
    };
    for (const [name, page] of Object.entries(pages)) {
      expect({ name, withinCap: page.page.length <= 100 }).toEqual({ name, withinCap: true });
    }
    expect({ public: pages.public.page.length, isDone: pages.public.isDone }).toEqual({ public: 100, isDone: false });
  });
});

describe("batch jobs drain their whole queue", () => {
  test("admin removal: a removed tool's 101 pending requests can't be approved, and all end declined", async () => {
    const t = setup();
    const { owner, admin, ownerId, borrowerId } = await people(t);
    const [toolId] = await insertTools(t, ownerId, 1);
    const today = appToday();
    const ids = await insertLoans(
      t,
      Array.from({ length: 101 }, (_, i) => ({
        toolId, ownerId, borrowerId, startDate: addDays(today, 1 + i), endDate: addDays(today, 1 + i), status: "requested" as const,
      })),
    );
    await admin.mutation(api.admin.removeListing, { toolId, reason: "Not a real tool" });
    // Synchronous guarantee: the tool is inactive in the same transaction.
    await expectCode(owner.mutation(api.loans.approve, { loanId: ids[0] }), "INVALID_STATE");
    await expectCode(owner.mutation(api.loans.approve, { loanId: ids[100] }), "INVALID_STATE");
    await t.finishAllScheduledFunctions(vi.runAllTimers, 5000);
    expect(count(await statuses(t, ids))).toEqual({ declined: 101 });
    const declinedEvents = await t.run(async (ctx) =>
      (await ctx.db.query("outbox").collect()).filter((event) => event.type === "request.declined").length,
    );
    expect(declinedEvents).toBe(101);
  });

  test("expireRequests: 101 requests whose start passed all become expired", async () => {
    const t = setup();
    const { ownerId, borrowerId } = await people(t);
    const tools = await insertTools(t, ownerId, 101);
    const yesterday = addDays(appToday(), -1);
    const ids = await insertLoans(t, tools.map((toolId) => ({ toolId, ownerId, borrowerId, startDate: yesterday, endDate: appToday(), status: "requested" as const })));
    await t.mutation(internal.loans.expireRequests, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers, 5000);
    expect(count(await statuses(t, ids))).toEqual({ expired: 101 });
  });

  test("watchdog: 101 expired leases all become uncertain", async () => {
    const t = setup();
    const { ownerId, borrowerId } = await people(t);
    const tools = await insertTools(t, ownerId, 1);
    const [loanId] = await insertLoans(t, [{ toolId: tools[0], ownerId, borrowerId, startDate: "2026-12-01", endDate: "2026-12-02", status: "approved" }]);
    await t.run(async (ctx) => {
      for (let i = 0; i < 101; i += 1) {
        await ctx.db.insert("reminders", { key: `rem:${loanId}:x${i}`, loanId, date: appToday(), status: "claimed", leaseUntil: Date.now() - 1, runId: "r", updatedAt: 0 });
      }
    });
    await t.mutation(internal.reminders.watchdog, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers, 5000);
    const left = await t.run(async (ctx) => (await ctx.db.query("reminders").collect()).map((row) => row.status));
    expect(count(left)).toEqual({ uncertain: 101 });
  });

  test("receipts purge: 501 old request receipts are all deleted", async () => {
    const t = setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < 501; i += 1) await ctx.db.insert("requestReceipts", { requestId: `r${i}`, receivedAt: 0, response: null });
    });
    await t.mutation(internal.receipts.purge, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers, 5000);
    expect(await t.run(async (ctx) => (await ctx.db.query("requestReceipts").collect()).length)).toBe(0);
  });
});

describe("existence checks read one indexed row", () => {
  test("a borrower's overlapping duplicate is refused even behind 100 other requests", async () => {
    const t = setup();
    const { borrower, ownerId } = await people(t);
    const [toolId] = await insertTools(t, ownerId, 1);
    const today = appToday();
    const others = await t.run(async (ctx) => {
      const ids: Id<"users">[] = [];
      for (let i = 0; i < 100; i += 1) {
        ids.push(await ctx.db.insert("users", { externalId: `user_x${i}`, email: `x${i}@example.test`, name: `X ${i}`, role: "user", trustedLender: false, clerkVersion: 1 }));
      }
      return ids;
    });
    await insertLoans(t, others.map((borrowerId) => ({ toolId, ownerId, borrowerId, startDate: addDays(today, 1), endDate: addDays(today, 2), status: "requested" as const })));
    await borrower.mutation(api.loans.request, { toolId, startDate: addDays(today, 1), endDate: addDays(today, 3) });
    await expectCode(borrower.mutation(api.loans.request, { toolId, startDate: addDays(today, 2), endDate: addDays(today, 4) }), "CONFLICT");
  });
});

// The WF2 protocol: page through `due` with its cursor, claim and ack each item.
async function runWf2(t: Tester, runId: string) {
  let cursor: string | null = null;
  let today: string | undefined;
  let claimed = 0;
  for (let round = 1; round <= 10; round += 1) {
    const due = (await t.mutation(internal.reminders.due, {
      requestId: `${runId}:due:${round}`, runId, ts: Date.now(), ...(cursor ? { cursor, today } : {}),
    })) as { body: { today: string; items: Array<{ loanId: string; reminderKey: string }>; cursor?: string; isDone?: boolean } };
    today = due.body.today;
    for (const item of due.body.items) {
      const claim = (await t.mutation(internal.reminders.claim, {
        requestId: `${runId}:claim:${item.loanId}`, runId, reminderKey: item.reminderKey, loanId: item.loanId, ts: Date.now(),
      })) as { body: { claimed: boolean } };
      if (!claim.body.claimed) continue;
      claimed += 1;
      await t.mutation(internal.reminders.ack, { requestId: `${runId}:ack:${item.loanId}`, reminderKey: item.reminderKey, status: "sent", ts: Date.now() });
    }
    if (due.body.isDone !== false || !due.body.cursor) break;
    cursor = due.body.cursor;
  }
  return claimed;
}

describe("overdue reminders", () => {
  test("101 overdue loans each get exactly one reminder in one run, and a second run sends none", async () => {
    const t = setup();
    const { ownerId, borrowerId } = await people(t);
    const tools = await insertTools(t, ownerId, 101);
    const ids = await insertLoans(t, tools.map((toolId) => ({ toolId, ownerId, borrowerId, startDate: "2026-12-01", endDate: "2026-12-03", status: "approved" as const })));
    expect(await runWf2(t, "run-1")).toBe(101);
    const sent = await t.run(async (ctx) => {
      const rows = await ctx.db.query("reminders").collect();
      return new Set(rows.filter((row) => row.status === "sent").map((row) => row.loanId)).size;
    });
    expect(sent).toBe(ids.length);
    expect(await runWf2(t, "run-2")).toBe(0);
  });
});

describe("every client page size goes through capped()", () => {
  test("no query passes paginationOpts to paginate() without capping it", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const dir = join(process.cwd(), "convex");
    const uncapped = readdirSync(dir)
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.endsWith(".helpers.ts"))
      .flatMap((file) =>
        [...readFileSync(join(dir, file), "utf8").matchAll(/\.paginate\(([^)]*)/g)]
          .filter((m) => /paginationOpts/.test(m[1]) && !/^capped\(/.test(m[1].trim()))
          .map((m) => `${file}: .paginate(${m[1]})`),
      );
    expect(uncapped).toEqual([]);
  });
});
