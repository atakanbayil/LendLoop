import type { WorkId } from "@convex-dev/workpool";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import * as adminModule from "./admin";
import { failureReason } from "./outbox";
import { addDays, appToday } from "./lib/dates";
import { seedUser, setup } from "./test.helpers";
import wf1 from "../n8n/wf1-request-notify.json";

// The workpool schedules its own run of sendEvent. With real timers that run
// fires whenever the machine is slow enough (it did on CI) and adds a fetch the
// test did not make. Fake timers keep scheduled work parked until a test asks.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const drill = {
  name: "Bosch drill",
  category: "power_tools" as const,
  condition: "good" as const,
  description: "Corded drill",
};

async function requested(t: ReturnType<typeof setup>) {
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
  const today = appToday();
  const loanId = await borrower.mutation(api.loans.request, {
    toolId,
    startDate: addDays(today, 1),
    endDate: addDays(today, 2),
  });
  const event = await t.run(async (ctx) => {
    const row = await ctx.db
      .query("outbox")
      .withIndex("byLoan", (q) => q.eq("loanId", loanId))
      .unique();
    if (!row) throw new Error("missing event");
    return row;
  });
  return { owner, borrower, loanId, event };
}

function finish(
  t: ReturnType<typeof setup>,
  eventId: string,
  result:
    | { kind: "success"; returnValue: { sent: true } }
    | { kind: "failed"; error: string }
    | { kind: "canceled" },
) {
  return t.mutation(internal.outbox.onSendComplete, {
    workId: "work-test" as WorkId,
    context: { eventId },
    result,
  });
}

describe("outbox", () => {
  test("T-INT-1 a 200 from n8n marks the event sent", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ sent: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const t = setup();
    const { event } = await requested(t);
    await t.action(internal.outbox.sendEvent, { eventId: event.eventId });
    await finish(t, event.eventId, { kind: "success", returnValue: { sent: true } });
    const row = await t.run(async (ctx) => ctx.db.get(event._id));
    expect(row?.status).toBe("sent");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  test("T-INT-4 a 401 fails in one attempt", async () => {
    const fetchMock = vi.fn(async () => new Response("no", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    const t = setup();
    const { event } = await requested(t);
    await expect(
      t.action(internal.outbox.sendEvent, { eventId: event.eventId }),
    ).rejects.toThrow();
    await finish(t, event.eventId, { kind: "failed", error: "notifier 401" });
    const row = await t.run(async (ctx) => ctx.db.get(event._id));
    expect(row?.status).toBe("failed");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  test("T-INT-5 a deleted recipient is skipped", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const t = setup();
    const { event } = await requested(t);
    await t.mutation(internal.users.applyClerkEvent, {
      svixId: "svix_owner_deleted",
      version: 9_000_000_000_000,
      type: "user.deleted",
      data: { id: "user_owner" },
    });
    await expect(
      t.action(internal.outbox.sendEvent, { eventId: event.eventId }),
    ).rejects.toThrow();
    await finish(t, event.eventId, { kind: "failed", error: "recipient deleted" });
    const row = await t.run(async (ctx) => ctx.db.get(event._id));
    expect(row?.status).toBe("skipped");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("T-INT-16 a failed event stores the reason, not the runtime's prefix and stack", async () => {
    const t = setup();
    const { event } = await requested(t);
    const printed = "Uncaught Error: notifier 500\n    at handler (../../convex/outbox.ts:140:24)\n";
    await finish(t, event.eventId, { kind: "failed", error: printed });
    const row = await t.run(async (ctx) => ctx.db.get(event._id));
    expect(row).toMatchObject({ status: "failed", lastError: "notifier 500" });
  });

  test.each([
    ["Uncaught Error: notifier 500 at handler (../../convex/outbox.ts:140:24)", "notifier 500"],
    ["Uncaught Error: fetch failed\n    at handler (../../convex/outbox.ts:134:12)", "fetch failed"],
    ["Uncaught TypeError: x is not a function", "x is not a function"],
    ["recipient deleted", "recipient deleted"],
    ["notifier 401", "notifier 401"],
    ["", "unknown error"],
  ])("failureReason(%j) is %j", (printed, reason) => {
    expect(failureReason(printed)).toBe(reason);
  });

  test("T-INT-6 an event that is already sent does not fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const t = setup();
    const { event } = await requested(t);
    await finish(t, event.eventId, { kind: "success", returnValue: { sent: true } });
    await t.action(internal.outbox.sendEvent, { eventId: event.eventId });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("T-INT-2-unit a single 503 is retried into one sent event", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      if (calls === 1) return new Response("down", { status: 503 });
      return new Response(JSON.stringify({ sent: true }), { status: 200 });
    });
    const t = setup();
    const { event } = await requested(t);
    await expect(
      t.action(internal.outbox.sendEvent, { eventId: event.eventId }),
    ).rejects.toThrow();
    await t.action(internal.outbox.sendEvent, { eventId: event.eventId });
    await finish(t, event.eventId, { kind: "success", returnValue: { sent: true } });
    const row = await t.run(async (ctx) => ctx.db.get(event._id));
    expect(row?.status).toBe("sent");
    expect(calls).toBe(2);
    await t.mutation(internal.mockInbox.deliver, {
      idempotencyKey: event.eventId,
      to: "owner@example.test",
      subject: "Request",
      text: "hello",
    });
    await t.mutation(internal.mockInbox.deliver, {
      idempotencyKey: event.eventId,
      to: "owner@example.test",
      subject: "Request",
      text: "hello",
    });
    const inbox = await t.run(async (ctx) => ctx.db.query("mockInbox").take(10));
    expect(inbox).toHaveLength(1);
  });

  test("T-INT-3-unit after four failures the event stays failed and visible, with no resend path", async () => {
    vi.stubGlobal("fetch", async () => new Response("down", { status: 500 }));
    const t = setup();
    const { owner, event } = await requested(t);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await expect(
        t.action(internal.outbox.sendEvent, { eventId: event.eventId }),
      ).rejects.toThrow();
    }
    await finish(t, event.eventId, { kind: "failed", error: "notifier 500" });
    const row = await t.run(async (ctx) => ctx.db.get(event._id));
    expect(row?.status).toBe("failed");
    await t.mutation(internal.users.setRole, { email: "owner@example.test", role: "admin" });
    const failed = await owner.query(api.admin.failedEvents, { paginationOpts: { numItems: 20, cursor: null } });
    expect(failed.page.map((row) => row.eventId)).toContain(event.eventId);
    // A resend could fall outside Resend's 24 h idempotency window and mail twice.
    expect(Object.keys(adminModule)).not.toContain("retryEvent");
  });

  test("WF1 builds the same email body every time it evaluates one event", async () => {
    const t = setup();
    const { event } = await requested(t);
    const first = await t.query(internal.outbox.loadForSend, { eventId: event.eventId });
    // Between two workpool attempts, the owner (the recipient) renames themselves.
    await t.mutation(internal.users.applyClerkEvent, {
      svixId: "svix_owner_rename",
      version: 1_700_000_000_001,
      type: "user.updated",
      data: {
        id: "user_owner",
        first_name: "Ayşe",
        last_name: "Yilmaz",
        primary_email_address_id: "em_user_owner",
        email_addresses: [{ id: "em_user_owner", email_address: "owner@example.test" }],
      },
    });
    const second = await t.query(internal.outbox.loadForSend, { eventId: event.eventId });
    expect(first.outcome).toBe("send");
    expect(wf1EmailBody(second)).toBe(wf1EmailBody(first));
  });
});

// Evaluates WF1's Set Compose and Send expressions exactly as stored in the repo.
function wf1EmailBody(event: unknown): string {
  const node = (name: string) => wf1.nodes.find((n) => n.name === name);
  const run = (expression: string, json: unknown) => {
    const match = /^=\{\{([\s\S]*)\}\}$/.exec(expression);
    if (!match) throw new Error(`not an expression: ${expression}`);
    const $ = () => ({ item: { json: { fromAddress: "LendLoop <test@example.test>" } } });
    return new Function("$json", "$", `return (${match[1]});`)(json, $) as string;
  };
  const compose = node("Set Compose")?.parameters as { assignments: { assignments: Array<{ name: string; value: string }> } };
  const field = (name: string) => compose.assignments.assignments.find((a) => a.name === name)?.value ?? "";
  const subject = run(field("subject"), { event });
  const text = run(field("text"), { event });
  const send = node("Send")?.parameters as { jsonBody: string };
  return run(send.jsonBody, { event, subject, text });
}

