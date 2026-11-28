// INV-05: automation write-backs never touch the loans table.
// Static: the automation modules only read loans. Dynamic: a full claim/lease
// run, a late ack after the return, and the watchdog leave every loan row unchanged.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import { addDays, appToday } from "./lib/dates";
import { seedUser, setup } from "./test.helpers";

const AUTOMATION = ["reminders.ts", "outbox.ts", "receipts.ts", "mockInbox.ts"];

describe("INV-05 automation never writes loans", () => {
  test("static: no insert/patch/replace/delete on a loan in automation modules", () => {
    for (const file of AUTOMATION) {
      const source = readFileSync(join(process.cwd(), "convex", file), "utf8");
      expect({ file, insertsLoans: /insert\(\s*"loans"/.test(source) }).toEqual({ file, insertsLoans: false });
      const writes = [...source.matchAll(/ctx\.db\.(patch|replace|delete)\(\s*([\w.]+)/g)].map((m) => m[2]);
      for (const target of writes) {
        expect({ file, target }).not.toMatchObject({ target: expect.stringMatching(/^loan(\.|Id|_id|$)/) });
      }
    }
  });

  test("dynamic: due → claim → return → late ack → finish → watchdog leaves loans as the users set them", async () => {
    const t = setup();
    const owner = await seedUser(t, { id: "user_owner", email: "owner@example.test", first: "Ayse", last: "Yilmaz", svixId: "s1" });
    await seedUser(t, { id: "user_borrower", email: "borrower@example.test", first: "Bora", last: "Kaya", svixId: "s2" });
    const toolId = await owner.mutation(api.tools.create, {
      name: "Drill", category: "power_tools", condition: "good", description: "",
    });
    const today = appToday();
    const loanId = await t.run(async (ctx) => {
      const tool = await ctx.db.get(toolId);
      const borrower = await ctx.db.query("users").withIndex("byExternalId", (q) => q.eq("externalId", "user_borrower")).unique();
      return await ctx.db.insert("loans", {
        toolId, toolName: tool!.name, ownerId: tool!.ownerId, borrowerId: borrower!._id,
        startDate: addDays(today, -5), endDate: addDays(today, -2), status: "approved", createdAt: Date.now(),
      });
    });

    const due = await t.mutation(internal.reminders.due, { requestId: "d1", runId: "r1", ts: Date.now() });
    const key = (due.body as { items: { reminderKey: string }[] }).items[0].reminderKey;
    expect(key).toBe(`rem:${loanId}:${today}`);
    await t.mutation(internal.reminders.claim, { requestId: "c1", runId: "r1", reminderKey: key, loanId, ts: Date.now() });

    await owner.mutation(api.loans.markReturned, { loanId });
    const afterReturn = await t.run(async (ctx) => ctx.db.get(loanId));

    await t.mutation(internal.reminders.ack, { requestId: "a1", reminderKey: key, status: "sent", ts: Date.now() });
    await t.mutation(internal.reminders.finish, { requestId: "f1", runId: "r1", due: 1, sent: 1, failed: 0, uncertain: 0, ts: Date.now() });
    await t.mutation(internal.reminders.watchdog, {});

    const final = await t.run(async (ctx) => ctx.db.get(loanId));
    expect(final).toEqual(afterReturn);
    expect(final?.status).toBe("returned");
    const reminder = await t.run(async (ctx) => ctx.db.query("reminders").withIndex("byKey", (q) => q.eq("key", key)).unique());
    expect(reminder?.status).toBe("sent");
  });
});
