import type { WorkId } from "@convex-dev/workpool";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { addDays, appToday } from "./lib/dates";
import { seedUser, setup } from "./test.helpers";

afterEach(() => {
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

  test("T-INT-3-unit retry after four failures sends once", async () => {
    let fail = true;
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      if (fail) return new Response("down", { status: 500 });
      return new Response(JSON.stringify({ sent: true }), { status: 200 });
    });
    const t = setup();
    const { owner, event } = await requested(t);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await expect(
        t.action(internal.outbox.sendEvent, { eventId: event.eventId }),
      ).rejects.toThrow();
    }
    await finish(t, event.eventId, { kind: "failed", error: "notifier 500" });
    await t.mutation(internal.users.setRole, {
      email: "owner@example.test",
      role: "admin",
    });
    await owner.mutation(api.admin.retryEvent, { eventId: event.eventId });
    fail = false;
    await t.action(internal.outbox.sendEvent, { eventId: event.eventId });
    await finish(t, event.eventId, { kind: "success", returnValue: { sent: true } });
    const row = await t.run(async (ctx) => ctx.db.get(event._id));
    expect(row?.status).toBe("sent");
    expect(calls).toBeGreaterThanOrEqual(5);
  });
});
