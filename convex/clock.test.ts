// ADR-18: queries never read the clock. The client sends `today`; the server only
// checks that it is a real date within one day of its own. Mutations keep server time.
import { describe, expect, test } from "vitest";
import { api } from "./_generated/api";
import { addDays, appToday } from "./lib/dates";
import { expectCode, firstPage, seedUser, setup } from "./test.helpers";

async function world() {
  const t = setup();
  const owner = await seedUser(t, { id: "user_owner", email: "owner@example.test", first: "Ayse", last: "Yilmaz", svixId: "s1" });
  const borrower = await seedUser(t, { id: "user_borrower", email: "borrower@example.test", first: "Bora", last: "Kaya", svixId: "s2" });
  const toolId = await owner.mutation(api.tools.create, { name: "Drill", category: "power_tools", condition: "good", description: "" });
  const today = appToday();
  // A loan whose last day is today: "out" today, "overdue" tomorrow.
  await t.run(async (ctx) => {
    const tool = await ctx.db.get(toolId);
    const b = await ctx.db.query("users").withIndex("byExternalId", (q) => q.eq("externalId", "user_borrower")).unique();
    await ctx.db.insert("loans", {
      toolId, toolName: tool!.name, ownerId: tool!.ownerId, borrowerId: b!._id,
      startDate: addDays(today, -2), endDate: today, status: "approved", createdAt: Date.now(),
    });
  });
  return { t, owner, borrower, today };
}

const page = { numItems: 10, cursor: null };

describe("ADR-18 today is a query argument", () => {
  test("an invalid or far-off today is INVALID_INPUT on every time-dependent query", async () => {
    const w = await world();
    for (const today of ["not-a-date", "2026-02-30", addDays(w.today, 2), addDays(w.today, -2)]) {
      await expectCode(w.t.query(api.public.listAvailableTools, { today, paginationOpts: firstPage }), "INVALID_INPUT");
      await expectCode(w.borrower.query(api.tools.list, { today, paginationOpts: firstPage }), "INVALID_INPUT");
      await expectCode(w.borrower.query(api.loans.mine, { paginationOpts: page, today }), "INVALID_INPUT");
      await expectCode(w.owner.query(api.loans.incoming, { paginationOpts: page, today }), "INVALID_INPUT");
    }
  });

  test("one day either side is accepted", async () => {
    const w = await world();
    for (const today of [addDays(w.today, -1), w.today, addDays(w.today, 1)]) {
      await w.borrower.query(api.tools.list, { today, paginationOpts: firstPage });
    }
  });

  test("same data, different today: the derived phase follows the argument", async () => {
    const w = await world();
    const tomorrow = addDays(w.today, 1);
    const [toolToday] = (await w.borrower.query(api.tools.list, { today: w.today, paginationOpts: firstPage })).page;
    const [toolTomorrow] = (await w.borrower.query(api.tools.list, { today: tomorrow, paginationOpts: firstPage })).page;
    expect(toolToday.phase).toBe("out");
    expect(toolTomorrow.phase).toBe("overdue");
    const incomingToday = await w.owner.query(api.loans.incoming, { paginationOpts: page, today: w.today });
    const incomingTomorrow = await w.owner.query(api.loans.incoming, { paginationOpts: page, today: tomorrow });
    expect(incomingToday.page[0].phase).toBe("out");
    expect(incomingTomorrow.page[0].phase).toBe("overdue");
  });

  test("the app timezone is public so the client can compute today", async () => {
    const w = await world();
    expect(await w.t.query(api.public.timeZone, {})).toBe("Europe/Istanbul");
  });
});

// Convex crons run in UTC. A job that depends on the APP_TIMEZONE calendar runs
// often and works out "today" itself, so neither the timezone nor DST moves it.
describe("crons do not depend on the UTC wall clock", () => {
  test("no job is pinned to a UTC hour, and expiry runs at least hourly", async () => {
    const { default: crons } = await import("./crons");
    const jobs = Object.entries(crons.crons).map(([name, job]) => ({ name, schedule: job.schedule }));
    for (const { name, schedule } of jobs) {
      expect({ name, type: schedule.type }).not.toMatchObject({ type: expect.stringMatching(/^(cron|daily|weekly|monthly)$/) });
    }
    const expiry = jobs.find((job) => job.name === "expireRequests")?.schedule;
    expect(expiry).toMatchObject({ type: "interval" });
    const every = expiry as { seconds?: number; minutes?: number; hours?: number };
    expect((every.seconds ?? 0) + (every.minutes ?? 0) * 60 + (every.hours ?? 0) * 3600).toBeLessThanOrEqual(3600);
  });
});
