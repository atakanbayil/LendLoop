// A list whose server filter removes every row of a page must not look empty
// (ADR-24). Drives the real queries page by page the way the client does
// (lib/pagedList.ts decides when to fetch the next page and when to say
// "nothing here").
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { addDays, appToday } from "./lib/dates";
import { isEmpty, MAX_AUTO_LOADS, PAGE_SIZE, shouldAutoLoad } from "../lib/pagedList";
import { seedUser, setup } from "./test.helpers";

vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-06T10:00:00+03:00"));
});

afterEach(() => {
  vi.useRealTimers();
});

type Page<T> = { page: T[]; isDone: boolean; continueCursor: string };

/** What the client shows after it stops loading by itself. */
async function asTheClientSees<T>(fetchPage: (cursor: string | null) => Promise<Page<T>>) {
  const rows: T[] = [];
  let page = await fetchPage(null);
  rows.push(...page.page);
  let autoLoads = 0;
  const status = () => (page.isDone ? "Exhausted" : "CanLoadMore") as "Exhausted" | "CanLoadMore";
  while (shouldAutoLoad({ status: status(), visible: rows.length, autoLoads, pageSize: PAGE_SIZE })) {
    autoLoads += 1;
    page = await fetchPage(page.continueCursor);
    rows.push(...page.page);
  }
  return { rows, autoLoads, empty: isEmpty({ status: status(), visible: rows.length }), status: status() };
}

async function people(t: ReturnType<typeof setup>) {
  const owner = await seedUser(t, { id: "user_owner", email: "owner@example.test", first: "Ayse", last: "Yilmaz", svixId: "s1" });
  const borrower = await seedUser(t, { id: "user_borrower", email: "borrower@example.test", first: "Bora", last: "Kaya", svixId: "s2" });
  const admin = await seedUser(t, { id: "user_admin", email: "admin@example.test", first: "Ceren", last: "Demir", svixId: "s3" });
  await t.mutation(internal.users.setRole, { email: "admin@example.test", role: "admin" });
  const ids = await t.run(async (ctx) => {
    const id = async (externalId: string) => (await ctx.db.query("users").withIndex("byExternalId", (q) => q.eq("externalId", externalId)).unique())!._id;
    return { ownerId: await id("user_owner"), borrowerId: await id("user_borrower") };
  });
  return { owner, borrower, admin, ...ids };
}

/** `busy` tools that a filter hides, created first, then `shown` tools it keeps (the first id is returned). */
async function hiddenThenOne(t: ReturnType<typeof setup>, busy: number, hide: "loaned" | "deletedOwner", shown = 1) {
  const { ownerId, borrowerId } = await people(t);
  const today = appToday();
  return await t.run(async (ctx) => {
    const ghostId: Id<"users"> = await ctx.db.insert("users", {
      externalId: "user_ghost", name: "Gone", role: "user", trustedLender: false, clerkVersion: 1, deletedAt: Date.now(),
    });
    for (let i = 0; i < busy; i += 1) {
      const toolId = await ctx.db.insert("tools", {
        ownerId: hide === "deletedOwner" ? ghostId : ownerId, name: `Hidden ${i}`, category: "other", condition: "good", description: "", active: true, createdAt: Date.now(),
      });
      if (hide === "loaned") {
        // Alternate overdue and reserved: both make the tool unavailable today.
        const [start, end] = i % 2 === 0 ? [-5, -2] : [3, 4];
        await ctx.db.insert("loans", {
          toolId, toolName: `Hidden ${i}`, ownerId, borrowerId, startDate: addDays(today, start), endDate: addDays(today, end), status: "approved", createdAt: Date.now(),
        });
      }
    }
    const ids: Id<"tools">[] = [];
    for (let n = 0; n < shown; n += 1) {
      ids.push(await ctx.db.insert("tools", { ownerId, name: `Shown ${n}`, category: "other", condition: "good", description: "", active: true, createdAt: Date.now() }));
    }
    return ids[0];
  });
}

const opts = (cursor: string | null) => ({ numItems: PAGE_SIZE, cursor });

describe("a filtered first page never reads as an empty list", () => {
  test("public page: a page of reserved and overdue tools, then one available tool", async () => {
    const t = setup();
    const shown = await hiddenThenOne(t, PAGE_SIZE, "loaned");
    const seen = await asTheClientSees((cursor) => t.query(api.public.listAvailableTools, { today: appToday(), paginationOpts: opts(cursor) }));
    expect(seen.rows.map((row) => row._id)).toEqual([shown]);
    expect(seen.empty).toBe(false);
  });

  test("board: a page of tools whose owner was deleted (read as removed), then one listed tool", async () => {
    const t = setup();
    const shown = await hiddenThenOne(t, PAGE_SIZE, "deletedOwner");
    const borrower = t.withIdentity({ subject: "user_borrower" });
    const seen = await asTheClientSees((cursor) => borrower.query(api.tools.list, { today: appToday(), paginationOpts: opts(cursor) }));
    expect(seen.rows.map((row) => row._id)).toContain(shown);
    expect(seen.empty).toBe(false);
  });

  test("admin listings: the same removed-owner page, seen by an admin", async () => {
    const t = setup();
    const shown = await hiddenThenOne(t, PAGE_SIZE, "deletedOwner");
    const admin = t.withIdentity({ subject: "user_admin" });
    const seen = await asTheClientSees((cursor) => admin.query(api.tools.list, { today: appToday(), paginationOpts: opts(cursor) }));
    expect(seen.rows.map((row) => row._id)).toContain(shown);
    expect(seen.empty).toBe(false);
  });

  test("past the cap the list stops loading by itself and still does not claim to be empty", async () => {
    const t = setup();
    await hiddenThenOne(t, PAGE_SIZE * (MAX_AUTO_LOADS + 2), "loaned");
    const seen = await asTheClientSees((cursor) => t.query(api.public.listAvailableTools, { today: appToday(), paginationOpts: opts(cursor) }));
    expect(seen.autoLoads).toBe(MAX_AUTO_LOADS);
    expect({ status: seen.status, empty: seen.empty }).toEqual({ status: "CanLoadMore", empty: false });
  });

  test("the first view fills up to a page: 24 hidden tools, then 25 available ones", async () => {
    const t = setup();
    await hiddenThenOne(t, PAGE_SIZE, "loaned", PAGE_SIZE + 1);
    const seen = await asTheClientSees((cursor) => t.query(api.public.listAvailableTools, { today: appToday(), paginationOpts: opts(cursor) }));
    expect({ rows: seen.rows.length, empty: seen.empty }).toEqual({ rows: PAGE_SIZE, empty: false });
  });

  test("a page with one visible row among hidden ones is not where the first view stops: 23 hidden, then 25 available", async () => {
    const t = setup();
    await hiddenThenOne(t, PAGE_SIZE - 1, "loaned", PAGE_SIZE + 1);
    const seen = await asTheClientSees((cursor) => t.query(api.public.listAvailableTools, { today: appToday(), paginationOpts: opts(cursor) }));
    expect(seen.rows.length).toBeGreaterThanOrEqual(PAGE_SIZE);
  });

  test("the rule: keep loading until a page's worth is visible, the list ends, or the cap", () => {
    const base = { pageSize: PAGE_SIZE, autoLoads: 1 };
    expect(shouldAutoLoad({ ...base, status: "CanLoadMore", visible: 0 })).toBe(true);
    expect(shouldAutoLoad({ ...base, status: "CanLoadMore", visible: 1 })).toBe(true);
    expect(shouldAutoLoad({ ...base, status: "CanLoadMore", visible: PAGE_SIZE - 1 })).toBe(true);
    expect(shouldAutoLoad({ ...base, status: "CanLoadMore", visible: PAGE_SIZE })).toBe(false);
    expect(shouldAutoLoad({ ...base, status: "Exhausted", visible: 1 })).toBe(false);
    expect(shouldAutoLoad({ ...base, status: "LoadingMore", visible: 1 })).toBe(false);
    expect(shouldAutoLoad({ ...base, status: "CanLoadMore", visible: 1, autoLoads: MAX_AUTO_LOADS })).toBe(false);
  });

  test("an empty list says so only once every page is read", () => {
    expect(isEmpty({ status: "CanLoadMore", visible: 0 })).toBe(false);
    expect(isEmpty({ status: "LoadingMore", visible: 0 })).toBe(false);
    expect(isEmpty({ status: "LoadingFirstPage", visible: 0 })).toBe(false);
    expect(isEmpty({ status: "Exhausted", visible: 0 })).toBe(true);
    expect(isEmpty({ status: "Exhausted", visible: 1 })).toBe(false);
  });
});
