// convex/testing.ts holds dev-only helpers. They are internal (no client can
// call them) and refuse to run unless ALLOW_TEST_HELPERS is "true".
import { afterEach, describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import { addDays, appToday } from "./lib/dates";
import * as testing from "./testing";
import { expectCode, seedUser, setup } from "./test.helpers";

afterEach(() => {
  process.env.ALLOW_TEST_HELPERS = "true";
});

async function requestedLoan(t: ReturnType<typeof setup>) {
  const owner = await seedUser(t, { id: "user_owner", email: "owner@example.test", first: "Ayse", last: "Yilmaz", svixId: "s1" });
  const borrower = await seedUser(t, { id: "user_borrower", email: "borrower@example.test", first: "Bora", last: "Kaya", svixId: "s2" });
  const toolId = await owner.mutation(api.tools.create, { name: "Drill", category: "power_tools", condition: "good", description: "" });
  const today = appToday();
  return borrower.mutation(api.loans.request, { toolId, startDate: addDays(today, 2), endDate: addDays(today, 3) });
}

describe("testing helpers", () => {
  test("every export is an internal function", () => {
    for (const [name, fn] of Object.entries(testing)) {
      expect({ name, internal: (fn as { isInternal?: boolean }).isInternal }).toEqual({ name, internal: true });
    }
  });

  test("setLoanDates refuses unless ALLOW_TEST_HELPERS is true", async () => {
    const t = setup();
    const loanId = await requestedLoan(t);
    for (const value of [undefined, "false", "1"]) {
      if (value === undefined) delete process.env.ALLOW_TEST_HELPERS;
      else process.env.ALLOW_TEST_HELPERS = value;
      await expectCode(t.mutation(internal.testing.setLoanDates, { loanId, startDate: "2026-01-01", endDate: "2026-01-02" }), "FORBIDDEN");
    }
    const loan = await t.run(async (ctx) => ctx.db.get(loanId));
    expect(loan?.startDate).not.toBe("2026-01-01");
  });

  test("setLoanDates changes only the dates when enabled, and rejects a non-date", async () => {
    const t = setup();
    const loanId = await requestedLoan(t);
    const before = await t.run(async (ctx) => ctx.db.get(loanId));
    await t.mutation(internal.testing.setLoanDates, { loanId, startDate: "2026-01-01", endDate: "2026-01-02" });
    const after = await t.run(async (ctx) => ctx.db.get(loanId));
    expect(after).toEqual({ ...before, startDate: "2026-01-01", endDate: "2026-01-02" });
    await expectCode(t.mutation(internal.testing.setLoanDates, { loanId, startDate: "2026-02-30", endDate: "2026-03-01" }), "INVALID_INPUT");
  });
});
