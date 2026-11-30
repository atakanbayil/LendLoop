// INV-05: automation write-backs never touch the loans table.
// Behavioural (the proof): every function n8n, Clerk, the crons or the workpool
// can reach runs through its writing branches while the loans table is compared
// before and after. A coverage guard fails when http.ts or crons.ts gains an
// entry point this file does not exercise. Static: a cheap early warning only.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkId } from "@convex-dev/workpool";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { addDays, appToday } from "./lib/dates";
import { seedUser, setup } from "./test.helpers";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  process.env.NOTIFIER_IDEMPOTENT = "true";
});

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

// ---------------------------------------------------------------------------
// The whole automation surface, run branch by branch against a loans snapshot.

type Tester = ReturnType<typeof setup>;

/** Entry points that write loans on purpose: Convex's own state transitions, not automation write-backs. */
const WRITES_LOANS_BY_DESIGN: Record<string, string> = {
  "loans.expireRequests": "stores the expired phase (ADR-16); a loan transition, not a write-back",
};

/** Every internal function http.ts routes to or crons.ts schedules, plus the workpool's two. */
function automationSurface(): string[] {
  const names = new Set<string>(["outbox.sendEvent", "outbox.onSendComplete"]);
  for (const file of ["http.ts", "crons.ts"]) {
    const source = readFileSync(join(process.cwd(), "convex", file), "utf8");
    for (const match of source.matchAll(/internal\.(\w+)\.(\w+)/g)) names.add(`${match[1]}.${match[2]}`);
  }
  return [...names].sort();
}

async function automationWorld() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-06T10:00:00+03:00"));
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ sent: true }), { status: 200 }));
  const t = setup();
  const owner = await seedUser(t, { id: "user_owner", email: "owner@example.test", first: "Ayse", last: "Yilmaz", svixId: "s1" });
  await seedUser(t, { id: "user_borrower", email: "borrower@example.test", first: "Bora", last: "Kaya", svixId: "s2" });
  const today = appToday();
  const ids = await t.run(async (ctx) => {
    const ownerId = (await ctx.db.query("users").withIndex("byExternalId", (q) => q.eq("externalId", "user_owner")).unique())!._id;
    const borrowerId = (await ctx.db.query("users").withIndex("byExternalId", (q) => q.eq("externalId", "user_borrower")).unique())!._id;
    const tool = (name: string) =>
      ctx.db.insert("tools", { ownerId, name, category: "other", condition: "good", description: "", active: true, createdAt: Date.now() });
    const loan = async (status: "requested" | "approved" | "returned", start: number, end: number) =>
      ctx.db.insert("loans", {
        toolId: await tool(`Tool ${status} ${start}`), toolName: "Tool", ownerId, borrowerId,
        startDate: addDays(today, start), endDate: addDays(today, end), status, createdAt: Date.now(),
      });
    return {
      ownerId,
      borrowerId,
      overdue: await loan("approved", -5, -2),
      out: await loan("approved", -1, 1),
      pending: await loan("requested", 2, 3),
      returned: await loan("returned", -9, -7),
    };
  });
  return { t, owner, today, ...ids };
}

function loansSnapshot(t: Tester) {
  return t.run(async (ctx) => (await ctx.db.query("loans").collect()).sort((a, b) => a._id.localeCompare(b._id)));
}

type World = Awaited<ReturnType<typeof automationWorld>>;
type Scenario = ((w: World) => Promise<void>) | { prepare: (w: World) => Promise<void>; run: (w: World) => Promise<void> };

const SCENARIOS: Record<string, Scenario> = {
  "reminders.due": async ({ t }) => {
    await t.mutation(internal.reminders.due, { requestId: "due-1", runId: "run-1", ts: Date.now() });
  },
  "reminders.claim": async ({ t, overdue, today }) => {
    const key = `rem:${overdue}:${today}`;
    await t.mutation(internal.reminders.claim, { requestId: "c1", runId: "run-1", reminderKey: key, loanId: overdue, ts: Date.now() });
    await t.mutation(internal.reminders.claim, { requestId: "c2", runId: "run-2", reminderKey: key, loanId: overdue, ts: Date.now() });
    vi.advanceTimersByTime(16 * 60 * 1000);
    await t.mutation(internal.reminders.claim, { requestId: "c3", runId: "run-3", reminderKey: key, loanId: overdue, ts: Date.now() });
    process.env.NOTIFIER_IDEMPOTENT = "false";
    vi.advanceTimersByTime(16 * 60 * 1000);
    await t.mutation(internal.reminders.claim, { requestId: "c4", runId: "run-4", reminderKey: key, loanId: overdue, ts: Date.now() });
  },
  "reminders.ack": async ({ t, overdue, today }) => {
    const key = `rem:${overdue}:${today}`;
    await t.mutation(internal.reminders.claim, { requestId: "c1", runId: "run-1", reminderKey: key, loanId: overdue, ts: Date.now() });
    await t.mutation(internal.reminders.ack, { requestId: "a1", reminderKey: key, status: "failed", detail: "boom", ts: Date.now() });
    await t.mutation(internal.reminders.ack, { requestId: "a2", reminderKey: key, status: "sent", ts: Date.now() });
    await t.mutation(internal.reminders.ack, { requestId: "a3", reminderKey: key, status: "failed", ts: Date.now() });
  },
  "reminders.finish": async ({ t }) => {
    await t.mutation(internal.reminders.finish, { requestId: "f1", runId: "fresh-run", due: 1, sent: 1, failed: 0, uncertain: 0, ts: Date.now() });
    await t.mutation(internal.reminders.due, { requestId: "d2", runId: "known-run", ts: Date.now() });
    await t.mutation(internal.reminders.finish, { requestId: "f2", runId: "known-run", due: 0, sent: 0, failed: 0, uncertain: 0, ts: Date.now() });
  },
  "reminders.watchdog": async ({ t, overdue, today }) => {
    const key = `rem:${overdue}:${today}`;
    await t.mutation(internal.reminders.claim, { requestId: "c1", runId: "run-1", reminderKey: key, loanId: overdue, ts: Date.now() });
    vi.advanceTimersByTime(16 * 60 * 1000);
    await t.mutation(internal.reminders.watchdog, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
  },
  "receipts.purge": async ({ t }) => {
    await t.mutation(internal.reminders.due, { requestId: "old", runId: "run-old", ts: Date.now() });
    vi.advanceTimersByTime(8 * 24 * 60 * 60 * 1000);
    await t.mutation(internal.receipts.purge, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
  },
  "tools.purgeOrphanImages": async ({ t }) => {
    await t.run(async (ctx) => ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" })));
    vi.advanceTimersByTime(25 * 60 * 60 * 1000);
    await t.mutation(internal.tools.purgeOrphanImages, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
  },
  "users.applyClerkEvent": async ({ t }) => {
    const data = { id: "user_borrower", first_name: "B", last_name: "K", primary_email_address_id: "e", email_addresses: [{ id: "e", email_address: "new@example.test" }] };
    await t.mutation(internal.users.applyClerkEvent, { svixId: "u1", version: 1_800_000_000_000, type: "user.updated", data });
    await t.mutation(internal.users.applyClerkEvent, { svixId: "u2", version: 1_800_000_000_001, type: "user.deleted", data: { id: "user_borrower", deleted: true } });
    await t.mutation(internal.users.applyClerkEvent, { svixId: "u2", version: 1_800_000_000_001, type: "user.deleted", data: { id: "user_borrower", deleted: true } });
  },
  "mockInbox.deliver": async ({ t }) => {
    for (let i = 0; i < 2; i += 1) {
      await t.mutation(internal.mockInbox.deliver, { idempotencyKey: "k1", to: "a@example.test", subject: "s", text: "t" });
    }
    vi.advanceTimersByTime(25 * 60 * 60 * 1000);
    await t.mutation(internal.mockInbox.deliver, { idempotencyKey: "k1", to: "a@example.test", subject: "s2", text: "t2" });
  },
  "outbox.sendEvent": {
    // A user's decline enqueues the event (a loan write by the user, before the snapshot);
    // the workpool then runs sendEvent and onSendComplete.
    prepare: async ({ owner, pending }) => {
      await owner.mutation(api.loans.decline, { loanId: pending });
    },
    run: async ({ t }) => {
      await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
      const statuses = await t.run(async (ctx) => (await ctx.db.query("outbox").collect()).map((row) => row.status));
      expect(statuses).toContain("sent");
    },
  },
  "outbox.onSendComplete": async ({ t, ownerId, pending }) => {
    for (const [i, result] of ([
      { kind: "success", returnValue: { sent: true } },
      { kind: "failed", error: "notifier 500" },
      { kind: "failed", error: "recipient deleted" },
      { kind: "canceled" },
    ] as const).entries()) {
      await t.run(async (ctx) =>
        ctx.db.insert("outbox", { eventId: `e${i}`, type: "request.created", loanId: pending, recipientId: ownerId, status: "pending", createdAt: 0, updatedAt: 0 }),
      );
      await t.mutation(internal.outbox.onSendComplete, { workId: `w${i}` as WorkId, context: { eventId: `e${i}` }, result });
    }
  },
};

describe("INV-05 behavioural: no automation entry point writes a loan", () => {
  test("every entry point in http.ts, crons.ts and the workpool has a scenario here", () => {
    const covered = [...Object.keys(SCENARIOS), ...Object.keys(WRITES_LOANS_BY_DESIGN)].sort();
    expect(covered).toEqual(automationSurface());
  });

  test.each(Object.keys(SCENARIOS))("%s leaves the loans table exactly as it was", async (name) => {
    const w = await automationWorld();
    const scenario = SCENARIOS[name];
    const run = typeof scenario === "function" ? scenario : scenario.run;
    if (typeof scenario !== "function") await scenario.prepare(w);
    const before = await loansSnapshot(w.t);
    await run(w);
    expect(await loansSnapshot(w.t)).toEqual(before);
  }, 30_000);
});
