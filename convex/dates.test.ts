// Boundary tables for lib/dates.ts (ADR-19): closed loan ranges, month and year
// ends, DST days and the hours between UTC midnight and APP_TIMEZONE midnight.
import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import {
  addDays,
  appToday,
  daySpan,
  isWithinOneDay,
  latestEnd,
  loanDays,
  MAX_LOAN_DAYS,
  minutesOfDay,
  overlaps,
} from "./lib/dates";
import { checkDates, phaseOf } from "./lib/policy";
import { seedUser, setup } from "./test.helpers";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("loan length is the closed range [start, end]", () => {
  test.each([
    ["same day", "2026-12-10", "2026-12-10", 1],
    ["29 days", "2026-12-10", "2027-01-07", 29],
    ["30 days", "2026-12-10", "2027-01-08", 30],
    ["31 days", "2026-12-10", "2027-01-09", 31],
    ["across a leap day", "2028-02-28", "2028-03-01", 3],
    ["across February in a common year", "2027-02-28", "2027-03-01", 2],
  ])("%s", (_label, start, end, days) => {
    expect(loanDays(start, end)).toBe(days);
    expect(checkDates(start, end, start).ok).toBe(days <= MAX_LOAN_DAYS);
  });

  test("latestEnd is the last allowed day, for the date picker and the server alike", () => {
    for (const start of ["2026-12-10", "2027-02-01", "2028-02-15", "2026-12-31"]) {
      expect(loanDays(start, latestEnd(start))).toBe(MAX_LOAN_DAYS);
      expect(checkDates(start, latestEnd(start), start).ok).toBe(true);
      expect(checkDates(start, addDays(latestEnd(start), 1), start).ok).toBe(false);
    }
  });
});

describe("day arithmetic across month and year ends", () => {
  test.each([
    ["2026-01-31", 1, "2026-02-01"],
    ["2028-02-28", 1, "2028-02-29"],
    ["2027-02-28", 1, "2027-03-01"],
    ["2026-12-31", 1, "2027-01-01"],
    ["2027-01-01", -1, "2026-12-31"],
    ["2026-03-29", 1, "2026-03-30"], // DST starts in Europe
    ["2026-10-25", 1, "2026-10-26"], // DST ends in Europe
  ])("%s %+d day is %s", (from, days, to) => {
    expect(addDays(from, days)).toBe(to);
    expect(daySpan(from, to)).toBe(days);
  });

  test("overlap includes the shared first and last days", () => {
    const loan = { startDate: "2026-12-10", endDate: "2026-12-12" };
    expect(overlaps(loan, { startDate: "2026-12-12", endDate: "2026-12-14" })).toBe(true);
    expect(overlaps(loan, { startDate: "2026-12-13", endDate: "2026-12-14" })).toBe(false);
    expect(overlaps(loan, { startDate: "2026-12-08", endDate: "2026-12-10" })).toBe(true);
  });

  test("one day either side is the tolerance for the client's today", () => {
    expect(isWithinOneDay("2026-12-31", "2027-01-01")).toBe(true);
    expect(isWithinOneDay("2026-12-31", "2027-01-02")).toBe(false);
  });
});

describe("today in APP_TIMEZONE", () => {
  // Istanbul is UTC+3: from 21:00 to 23:59 UTC it is already the next day there.
  test.each([
    ["2026-12-01T20:59:00Z", "2026-12-01"],
    ["2026-12-01T21:00:00Z", "2026-12-02"],
    ["2026-12-01T23:59:00Z", "2026-12-02"],
    ["2026-12-31T21:30:00Z", "2027-01-01"],
  ])("at %s Istanbul's day is %s", (instant, day) => {
    expect(appToday(Date.parse(instant))).toBe(day);
  });

  test.each([
    // Berlin switches to summer time at 01:00 UTC on 29 Mar 2026 and back at 01:00 UTC on 25 Oct 2026.
    ["2026-03-28T22:59:00Z", "2026-03-28", 23 * 60 + 59],
    ["2026-03-28T23:00:00Z", "2026-03-29", 0],
    ["2026-03-29T01:00:00Z", "2026-03-29", 3 * 60],
    ["2026-03-29T22:00:00Z", "2026-03-30", 0],
    ["2026-10-24T22:00:00Z", "2026-10-25", 0],
    ["2026-10-25T01:30:00Z", "2026-10-25", 2 * 60 + 30],
    ["2026-10-25T23:00:00Z", "2026-10-26", 0],
  ])("with APP_TIMEZONE=Europe/Berlin, %s is %s at minute %i", (instant, day, minute) => {
    vi.stubEnv("APP_TIMEZONE", "Europe/Berlin");
    expect(appToday(Date.parse(instant))).toBe(day);
    expect(minutesOfDay("Europe/Berlin", Date.parse(instant))).toBe(minute);
  });

  test("a loan ending today turns overdue at local midnight, not at UTC midnight", () => {
    const loan = { status: "approved" as const, startDate: "2026-11-28", endDate: "2026-12-01" };
    expect(phaseOf(loan, appToday(Date.parse("2026-12-01T20:59:00Z")))).toBe("out");
    expect(phaseOf(loan, appToday(Date.parse("2026-12-01T21:00:00Z")))).toBe("overdue");
  });
});

describe("hourly expiry between UTC midnight and APP_TIMEZONE midnight", () => {
  async function requestStarting(t: ReturnType<typeof setup>, startDate: string) {
    await seedUser(t, { id: "user_owner", email: "owner@example.test", first: "Ayse", last: "Yilmaz", svixId: "s1" });
    await seedUser(t, { id: "user_borrower", email: "borrower@example.test", first: "Bora", last: "Kaya", svixId: "s2" });
    return await t.run(async (ctx) => {
      const ownerRow = await ctx.db.query("users").withIndex("byExternalId", (q) => q.eq("externalId", "user_owner")).unique();
      const borrower = await ctx.db.query("users").withIndex("byExternalId", (q) => q.eq("externalId", "user_borrower")).unique();
      const toolId = await ctx.db.insert("tools", {
        ownerId: ownerRow!._id, name: "Drill", category: "power_tools", condition: "good", description: "", active: true, createdAt: Date.now(),
      });
      return await ctx.db.insert("loans", {
        toolId, toolName: "Drill", ownerId: ownerRow!._id, borrowerId: borrower!._id,
        startDate, endDate: addDays(startDate, 1), status: "requested", createdAt: Date.now(),
      });
    });
  }

  test("at 21:30 UTC a request that started on the Istanbul day just ended is expired", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T21:30:00Z")); // 00:30 on 2 Dec in Istanbul
    const t = setup();
    const loanId = await requestStarting(t, "2026-12-01");
    await t.mutation(internal.loans.expireRequests, {});
    expect((await t.run(async (ctx) => ctx.db.get(loanId)))?.status).toBe("expired");
  });

  test("at 20:30 UTC the same request is still pending", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T20:30:00Z")); // 23:30 on 1 Dec in Istanbul
    const t = setup();
    const loanId = await requestStarting(t, "2026-12-01");
    await t.mutation(internal.loans.expireRequests, {});
    expect((await t.run(async (ctx) => ctx.db.get(loanId)))?.status).toBe("requested");
  });
});
