import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { isRunMissed } from "./lib/automation";
import { LEASE_MS } from "./reminders";
import { appTimeZone, appToday, minutesOfDay } from "./lib/dates";
import { expectCode, seedUser, setup } from "./test.helpers";
import wf2 from "../n8n/wf2-overdue.json";

afterEach(() => {
  vi.useRealTimers();
});

const drill = {
  name: "Bosch drill",
  category: "power_tools" as const,
  condition: "good" as const,
  description: "Corded drill",
};

async function overdueLoan() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-01T10:00:00+03:00"));
  const t = setup();
  const owner = await seedUser(t, {
    id: "user_owner",
    email: "owner@example.test",
    first: "Ayse",
    last: "Yilmaz",
    svixId: "svix_owner",
  });
  const borrower = await seedUser(t, {
    id: "user_borrower",
    email: "borrower@example.test",
    first: "Mehmet",
    last: "Demir",
    svixId: "svix_borrower",
  });
  const toolId = await owner.mutation(api.tools.create, drill);
  const loanId = await borrower.mutation(api.loans.request, {
    toolId,
    startDate: "2026-12-01",
    endDate: "2026-12-05",
  });
  await owner.mutation(api.loans.approve, { loanId });
  vi.setSystemTime(new Date("2026-12-06T00:30:00+03:00"));
  return { t, owner, toolId, loanId };
}

type DueBody = {
  today: string;
  items: Array<{
    loanId: Id<"loans">;
    reminderKey: string;
    to: string;
    toolName: string;
    endDate: string;
  }>;
  cursor: string;
  isDone: boolean;
};

function listDue(t: ReturnType<typeof setup>, requestId: string, runId: string) {
  return t.mutation(internal.reminders.due, {
    requestId,
    runId,
    ts: Date.now(),
  }) as Promise<{ status: number; body: DueBody }>;
}

describe("reminders", () => {
  test("T-INT-7 due on 6 Dec lists the loan ending 5 Dec", async () => {
    const { t, loanId } = await overdueLoan();
    const result = await listDue(t, "due-1", "run-1");
    expect(result.body.today).toBe("2026-12-06");
    expect(result.body.items).toEqual([
      expect.objectContaining({
        loanId,
        reminderKey: `rem:${loanId}:2026-12-06`,
        to: "borrower@example.test",
        toolName: "Bosch drill",
        endDate: "2026-12-05",
      }),
    ]);
  });

  test("T-INT-15 a due response is never stored with borrower emails; a repeat gets the same page again", async () => {
    const { t, loanId } = await overdueLoan();
    const first = await listDue(t, "due-pii", "run-pii");
    expect(first.body.items.map((item) => item.loanId)).toEqual([loanId]);
    const receipts = await t.run(async (ctx) => ctx.db.query("requestReceipts").collect());
    expect(JSON.stringify(receipts)).not.toContain("@");
    const repeat = await listDue(t, "due-pii", "run-pii");
    expect(repeat.body.items).toEqual(first.body.items);
  });

  test("T-INT-8 claim twice in one run", async () => {
    const { t, loanId } = await overdueLoan();
    const due = await listDue(t, "due-2", "run-2");
    const key = due.body.items[0].reminderKey;
    const first = await t.mutation(internal.reminders.claim, {
      requestId: "claim-1",
      runId: "run-2",
      reminderKey: key,
      loanId,
      ts: Date.now(),
    });
    const second = await t.mutation(internal.reminders.claim, {
      requestId: "claim-2",
      runId: "run-2",
      reminderKey: key,
      loanId,
      ts: Date.now(),
    });
    expect(first.body).toEqual({ claimed: true, status: "claimed" });
    expect(second.body).toEqual({ claimed: true, status: "claimed" });
  });

  test("T-INT-9 ack sent then ack failed stays sent", async () => {
    const { t, loanId } = await overdueLoan();
    const due = await listDue(t, "due-3", "run-3");
    const key = due.body.items[0].reminderKey;
    await t.mutation(internal.reminders.claim, {
      requestId: "claim-3",
      runId: "run-3",
      reminderKey: key,
      loanId,
      ts: Date.now(),
    });
    const sent = await t.mutation(internal.reminders.ack, {
      requestId: "ack-sent",
      reminderKey: key,
      status: "sent",
      ts: Date.now(),
    });
    const failed = await t.mutation(internal.reminders.ack, {
      requestId: "ack-failed",
      reminderKey: key,
      status: "failed",
      detail: "later",
      ts: Date.now(),
    });
    expect(sent.body).toEqual({ status: "sent" });
    expect(failed.body).toEqual({ status: "sent" });
  });

  test("T-INT-14 a claim from another run is refused until the lease ends, then reclaimed", async () => {
    const { t, loanId } = await overdueLoan();
    const key = `rem:${loanId}:2026-12-06`;
    const claim = (requestId: string, runId: string) =>
      t.mutation(internal.reminders.claim, { requestId, runId, reminderKey: key, loanId, ts: Date.now() });
    const claimedAt = Date.now();
    expect((await claim("l1", "run-a")).body).toEqual({ claimed: true, status: "claimed" });
    const row = await t.run(async (ctx) => ctx.db.query("reminders").withIndex("byKey", (q) => q.eq("key", key)).unique());
    expect(row?.leaseUntil).toBe(claimedAt + LEASE_MS);
    expect(LEASE_MS).toBe(15 * 60 * 1000);
    vi.setSystemTime(claimedAt + LEASE_MS - 1);
    expect((await claim("l2", "run-b")).body).toEqual({ claimed: false, status: "claimed" });
    vi.setSystemTime(claimedAt + LEASE_MS);
    expect((await claim("l3", "run-c")).body).toEqual({ claimed: true, status: "claimed" });
  });

  test("T-INT-10 claim after the lease", async () => {
    const idempotent = await overdueLoan();
    const due = await listDue(idempotent.t, "due-4", "run-4");
    const key = due.body.items[0].reminderKey;
    await idempotent.t.mutation(internal.reminders.claim, {
      requestId: "claim-4",
      runId: "run-4",
      reminderKey: key,
      loanId: idempotent.loanId,
      ts: Date.now(),
    });
    vi.setSystemTime(new Date("2026-12-06T00:50:00+03:00"));
    const reclaimed = await idempotent.t.mutation(internal.reminders.claim, {
      requestId: "claim-4b",
      runId: "run-4b",
      reminderKey: key,
      loanId: idempotent.loanId,
      ts: Date.now(),
    });
    expect(reclaimed.body).toEqual({ claimed: true, status: "claimed" });
  });

  test("T-INT-11 a returned loan is not due at claim", async () => {
    const { t, owner, loanId } = await overdueLoan();
    const due = await listDue(t, "due-6", "run-6");
    await owner.mutation(api.loans.markReturned, { loanId });
    const claim = await t.mutation(internal.reminders.claim, {
      requestId: "claim-6",
      runId: "run-6",
      reminderKey: due.body.items[0].reminderKey,
      loanId,
      ts: Date.now(),
    });
    expect(claim.body).toEqual({ claimed: false, status: "not_due" });
  });

  test("T-INT-12 the watchdog marks an expired lease uncertain", async () => {
    const { t, loanId } = await overdueLoan();
    const due = await listDue(t, "due-7", "run-7");
    const key = due.body.items[0].reminderKey;
    await t.mutation(internal.reminders.claim, {
      requestId: "claim-7",
      runId: "run-7",
      reminderKey: key,
      loanId,
      ts: Date.now(),
    });
    vi.setSystemTime(new Date("2026-12-06T00:50:00+03:00"));
    await t.mutation(internal.reminders.watchdog, {});
    const row = await t.run(async (ctx) =>
      ctx.db.query("reminders").withIndex("byKey", (q) => q.eq("key", key)).unique(),
    );
    expect(row?.status).toBe("uncertain");
    expect(row?.detail).toBe("lease expired without ack");
  });

  test("T-INT-13 a deleted borrower is skipped and a removed tool is still listed", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T10:00:00+03:00"));
    const t = setup();
    const owner = await seedUser(t, {
      id: "user_owner",
      email: "owner@example.test",
      first: "Ayse",
      last: "Yilmaz",
      svixId: "svix_owner",
    });
    const gone = await seedUser(t, {
      id: "user_gone",
      email: "gone@example.test",
      first: "Gone",
      last: "User",
      svixId: "svix_gone",
    });
    const kept = await seedUser(t, {
      id: "user_kept",
      email: "kept@example.test",
      first: "Kept",
      last: "User",
      svixId: "svix_kept",
    });
    const keptTool = await owner.mutation(api.tools.create, { ...drill, name: "Saw" });
    const goneTool = await owner.mutation(api.tools.create, drill);
    const keptLoan = await kept.mutation(api.loans.request, {
      toolId: keptTool,
      startDate: "2026-12-01",
      endDate: "2026-12-05",
    });
    const goneLoan = await gone.mutation(api.loans.request, {
      toolId: goneTool,
      startDate: "2026-12-01",
      endDate: "2026-12-04",
    });
    await owner.mutation(api.loans.approve, { loanId: keptLoan });
    await owner.mutation(api.loans.approve, { loanId: goneLoan });
    await t.mutation(internal.users.setRole, { email: "owner@example.test", role: "admin" });
    await owner.mutation(api.admin.removeListing, { toolId: keptTool, reason: "duplicate" });
    await t.mutation(internal.users.applyClerkEvent, {
      svixId: "svix_gone_deleted",
      version: 9_000_000_000_000,
      type: "user.deleted",
      data: { id: "user_gone" },
    });
    vi.setSystemTime(new Date("2026-12-06T00:30:00+03:00"));
    const due = await listDue(t, "due-8", "run-8");
    expect(due.body.items.map((item: { loanId: Id<"loans"> }) => item.loanId)).toEqual([
      keptLoan,
    ]);
    const skipped = await t.run(async (ctx) =>
      ctx.db
        .query("reminders")
        .withIndex("byKey", (q) => q.eq("key", `rem:${goneLoan}:2026-12-06`))
        .unique(),
    );
    expect(skipped?.status).toBe("skipped");
  });

  test("T-LIVE-3-unit a second run the same day lists nothing new", async () => {
    const { t, loanId } = await overdueLoan();
    const first = await listDue(t, "due-9", "run-9");
    const key = first.body.items[0].reminderKey;
    await t.mutation(internal.reminders.claim, {
      requestId: "claim-9",
      runId: "run-9",
      reminderKey: key,
      loanId,
      ts: Date.now(),
    });
    await t.mutation(internal.reminders.ack, {
      requestId: "ack-9",
      reminderKey: key,
      status: "sent",
      ts: Date.now(),
    });
    const second = await listDue(t, "due-9b", "run-9b");
    expect(second.body.items).toEqual([]);
  });

  test("T-OPS-1-unit a missed morning run is visible after 10:30", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-06T11:00:00+03:00"));
    const t = setup();
    const admin = await seedUser(t, {
      id: "user_admin",
      email: "admin@example.test",
      first: "Admin",
      last: "User",
      svixId: "svix_admin",
    });
    await t.mutation(internal.users.setRole, { email: "admin@example.test", role: "admin" });
    const before = await admin.query(api.admin.automationHealth, { today: appToday() });
    expect(before.finishedToday).toBe(false);
    expect(isRunMissed(minutesOfDay(appTimeZone()), before.finishedToday)).toBe(true);
    await t.mutation(internal.reminders.finish, {
      requestId: "finish-1",
      runId: "run-finished",
      due: 0,
      sent: 0,
      failed: 0,
      uncertain: 0,
      ts: Date.now(),
    });
    const after = await admin.query(api.admin.automationHealth, { today: appToday() });
    expect(after.finishedToday).toBe(true);
    expect(isRunMissed(minutesOfDay(appTimeZone()), after.finishedToday)).toBe(false);
    expect(after.lastRun?.runId).toBe("run-finished");
  });

  test("a run that stopped at its page limit shows in the Automation tab", async () => {
    const { t } = await overdueLoan();
    const admin = await seedUser(t, { id: "user_admin2", email: "admin2@example.test", first: "Admin", last: "Two", svixId: "svix_admin2" });
    await t.mutation(internal.users.setRole, { email: "admin2@example.test", role: "admin" });
    await t.mutation(internal.reminders.finish, {
      requestId: "finish-limit", runId: "run-limit", due: 3000, sent: 3000, failed: 0, uncertain: 0, hasMore: true, ts: Date.now(),
    });
    const health = await admin.query(api.admin.automationHealth, { today: appToday() });
    expect(health.lastRun).toMatchObject({ runId: "run-limit", due: 3000, hasMore: true });
  });

  test("activity returns the newest of 12 reminders first", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T10:00:00+03:00"));
    const t = setup();
    const owner = await seedUser(t, {
      id: "user_act_owner",
      email: "act-owner@example.test",
      first: "Ayse",
      last: "Yilmaz",
      svixId: "svix_act_owner",
    });
    const borrower = await seedUser(t, {
      id: "user_act_borrower",
      email: "act-borrower@example.test",
      first: "Mehmet",
      last: "Demir",
      svixId: "svix_act_borrower",
    });
    const toolId = await owner.mutation(api.tools.create, drill);
    const loanId = await borrower.mutation(api.loans.request, {
      toolId,
      startDate: "2026-12-02",
      endDate: "2026-12-03",
    });
    const base = Date.now();
    await t.run(async (ctx) => {
      for (let index = 0; index < 12; index += 1) {
        await ctx.db.insert("reminders", {
          key: `rem:${loanId}:row-${index}`,
          loanId,
          date: "2026-12-06",
          status: "sent",
          updatedAt: base + (index + 1) * 1000,
        });
      }
    });
    const activity = await owner.query(api.loans.activity, { loanId });
    expect(activity[0]?.at).toBe(base + 12_000);
    expect(activity.some((entry) => entry.at === base + 1000)).toBe(false);
    expect(activity.some((entry) => entry.at === base + 2000)).toBe(false);
  });

  test("activity: the owner, the borrower and an admin see the loan's notifications; anyone else is refused", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T10:00:00+03:00"));
    const t = setup();
    const person = (id: string) => seedUser(t, { id: `user_${id}`, email: `${id}@example.test`, first: "A", last: "B", svixId: `svix_${id}` });
    const owner = await person("owner");
    const borrower = await person("borrower");
    const stranger = await person("stranger");
    const admin = await person("admin");
    await t.mutation(internal.users.setRole, { email: "admin@example.test", role: "admin" });
    const toolId = await owner.mutation(api.tools.create, drill);
    const loanId = await borrower.mutation(api.loans.request, { toolId, startDate: "2026-12-02", endDate: "2026-12-03" });
    vi.advanceTimersByTime(1000);
    await owner.mutation(api.loans.approve, { loanId });
    for (const viewer of [owner, borrower, admin]) {
      const entries = await viewer.query(api.loans.activity, { loanId });
      // Newest first: the approval, then the request.
      expect(entries.map((entry) => [entry.kind, entry.type])).toEqual([
        ["notification", "request.approved"],
        ["notification", "request.created"],
      ]);
    }
    await expectCode(stranger.query(api.loans.activity, { loanId }), "FORBIDDEN");
  });

  test("invalid claim loan id is 400", async () => {
    const t = setup();
    const result = await t.mutation(internal.reminders.claim, {
      requestId: "claim-bad",
      runId: "run-bad",
      reminderKey: "rem:not-an-id:2026-12-06",
      loanId: "not-an-id",
      ts: Date.now(),
    });
    expect(result).toEqual({ status: 400, body: { error: "bad_request" } });
  });

  test("(c) the reminder body for one key is the same every time WF2 builds it", async () => {
    const { t, loanId } = await overdueLoan();
    const first = await listDue(t, "due-body-1", "run-body-1");
    // Same day, the borrower renames themselves in Clerk.
    await t.mutation(internal.users.applyClerkEvent, {
      svixId: "svix_borrower_rename",
      version: 1_700_000_000_001,
      type: "user.updated",
      data: {
        id: "user_borrower",
        first_name: "Memo",
        last_name: "Demir",
        primary_email_address_id: "em_user_borrower",
        email_addresses: [{ id: "em_user_borrower", email_address: "borrower@example.test" }],
      },
    });
    const second = await listDue(t, "due-body-2", "run-body-2");
    const key = `rem:${loanId}:2026-12-06`;
    expect(first.body.items[0].reminderKey).toBe(key);
    expect(second.body.items[0].reminderKey).toBe(key);
    expect(wf2ReminderBody(second.body.items[0])).toBe(wf2ReminderBody(first.body.items[0]));
  });
});

// Evaluates WF2's "Send reminder" body expression exactly as stored in the repo,
// with the due item standing in for $('Claim body').item.json.
function wf2ReminderBody(item: DueBody["items"][number]): string {
  const node = wf2.nodes.find((n) => n.name === "Send reminder");
  const expression = (node?.parameters as { jsonBody?: string } | undefined)?.jsonBody ?? "";
  const match = /^=\{\{([\s\S]*)\}\}$/.exec(expression);
  if (!match) throw new Error("Send reminder has no jsonBody expression");
  const json = (name: string) => (name === "Set Config" ? { fromAddress: "LendLoop <test@example.test>" } : item);
  const $ = (name: string) => ({ item: { json: json(name) }, first: () => ({ json: json(name) }) });
  return new Function("$", `return (${match[1]});`)($) as string;
}

