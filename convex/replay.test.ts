// Replay protection, endpoint by endpoint, through the real HTTP routes
// (docs/SECURITY.md lists exactly what is shown here).
//
// n8n → Convex (/reminders/*): HMAC over the raw body, then a 300 s window on
// `ts`. claim, ack and finish change state, so they also keep a request
// receipt for 10 minutes: a repeat inside the window replays the stored
// response and does not run again; after the window the signature check
// rejects it. due is a read with keyed writes: a repeat recomputes.
// Clerk → Convex: Svix signature with a 5-minute tolerance, svix-id kept 7 days.
// Notifier → mock inbox: bearer token, Idempotency-Key deduplication.
import { Webhook } from "svix";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { signHex } from "./lib/hmac";
import { seedUser, setup } from "./test.helpers";

type Tester = ReturnType<typeof setup>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-06T10:00:00+03:00"));
});

afterEach(() => {
  vi.useRealTimers();
});

async function signed(fields: Record<string, unknown>) {
  const body = JSON.stringify({ ts: Date.now(), ...fields });
  return { body, signature: `sha256=${await signHex(process.env.HMAC_SECRET_IN!, body)}` };
}

function post(t: Tester, path: string, message: { body: string; signature: string }) {
  return t.fetch(path, { method: "POST", headers: { "content-type": "application/json", "x-signature": message.signature }, body: message.body });
}

/** An approved loan that ended on 3 Dec, so it is overdue on 6 Dec. */
async function overdue(t: Tester) {
  const owner = await seedUser(t, { id: "user_owner", email: "owner@example.test", first: "Ayse", last: "Yilmaz", svixId: "s1" });
  await seedUser(t, { id: "user_borrower", email: "borrower@example.test", first: "Bora", last: "Kaya", svixId: "s2" });
  const toolId = await owner.mutation(api.tools.create, { name: "Drill", category: "power_tools", condition: "good", description: "" });
  const loanId: Id<"loans"> = await t.run(async (ctx) => {
    const tool = await ctx.db.get(toolId);
    const borrower = await ctx.db.query("users").withIndex("byExternalId", (q) => q.eq("externalId", "user_borrower")).unique();
    return await ctx.db.insert("loans", {
      toolId, toolName: tool!.name, ownerId: tool!.ownerId, borrowerId: borrower!._id,
      startDate: "2026-12-01", endDate: "2026-12-03", status: "approved", createdAt: Date.now(),
    });
  });
  return { loanId, key: `rem:${loanId}:2026-12-06` };
}

const reminder = (t: Tester, key: string) =>
  t.run(async (ctx) => ctx.db.query("reminders").withIndex("byKey", (q) => q.eq("key", key)).unique());

describe("n8n → Convex: state-changing routes replay their stored response and never run twice", () => {
  test("/reminders/claim: a replay a minute later returns the first answer and does not move the lease", async () => {
    const t = setup();
    const { loanId, key } = await overdue(t);
    const message = await signed({ requestId: "r1:claim:x", runId: "r1", reminderKey: key, loanId });
    const first = await (await post(t, "/reminders/claim", message)).json();
    const leaseUntil = (await reminder(t, key))?.leaseUntil;
    vi.advanceTimersByTime(60_000); // run again, a same-run claim would extend the lease
    const second = await post(t, "/reminders/claim", message);
    expect({ status: second.status, body: await second.json() }).toEqual({ status: 200, body: first });
    expect((await reminder(t, key))?.leaseUntil).toBe(leaseUntil);
  });

  test("/reminders/ack: a replayed 'failed' ack does not undo a newer run's claim", async () => {
    const t = setup();
    const { loanId, key } = await overdue(t);
    await post(t, "/reminders/claim", await signed({ requestId: "r1:claim:x", runId: "r1", reminderKey: key, loanId }));
    const failed = await signed({ requestId: "r1:ack:x", reminderKey: key, status: "failed", detail: "timeout" });
    await post(t, "/reminders/ack", failed);
    // A second run takes the failed reminder again.
    await post(t, "/reminders/claim", await signed({ requestId: "r2:claim:x", runId: "r2", reminderKey: key, loanId }));
    const replay = await post(t, "/reminders/ack", failed);
    expect(replay.status).toBe(200);
    expect(await reminder(t, key)).toMatchObject({ status: "claimed", runId: "r2" });
  });

  test("/reminders/finish: a replay does not rewrite the run's counts or finish time", async () => {
    const t = setup();
    const message = await signed({ requestId: "r1:finish", runId: "r1", due: 3, sent: 3, failed: 0, uncertain: 0 });
    await post(t, "/reminders/finish", message);
    const before = await t.run(async (ctx) => ctx.db.query("automationRuns").collect());
    vi.advanceTimersByTime(60_000);
    expect((await post(t, "/reminders/finish", message)).status).toBe(200);
    expect(await t.run(async (ctx) => ctx.db.query("automationRuns").collect())).toEqual(before);
  });

  test.each(["/reminders/claim", "/reminders/ack", "/reminders/finish", "/reminders/due"])(
    "%s: a replay after the 300 s window is 401, and a changed byte is 401",
    async (path) => {
      const t = setup();
      const fields: Record<string, Record<string, unknown>> = {
        "/reminders/claim": { requestId: "q:claim", runId: "q", reminderKey: "rem:x:2026-12-06", loanId: "x" },
        "/reminders/ack": { requestId: "q:ack", reminderKey: "rem:x:2026-12-06", status: "sent" },
        "/reminders/finish": { requestId: "q:finish", runId: "q", due: 0, sent: 0, failed: 0, uncertain: 0 },
        "/reminders/due": { requestId: "q:due", runId: "q" },
      };
      const message = await signed(fields[path]);
      expect((await post(t, path, { ...message, body: `${message.body} ` })).status).toBe(401);
      vi.advanceTimersByTime(301_000);
      expect((await post(t, path, message)).status).toBe(401);
    },
  );

  test("/reminders/due: a repeat recomputes the page and stores no receipt (reminders.test.ts checks the content)", async () => {
    const t = setup();
    await overdue(t);
    const message = await signed({ requestId: "r1:due:1", runId: "r1" });
    const first = await (await post(t, "/reminders/due", message)).json();
    const second = await (await post(t, "/reminders/due", message)).json();
    expect(second).toEqual(first);
    expect(await t.run(async (ctx) => ctx.db.query("requestReceipts").collect())).toEqual([]);
    expect(await t.run(async (ctx) => (await ctx.db.query("automationRuns").collect()).length)).toBe(1);
  });
});

describe("Clerk → Convex", () => {
  function webhookSecret() {
    const raw = new Uint8Array(24).map((_, i) => i + 3);
    return `wh${"sec_"}${btoa(String.fromCharCode(...raw))}`;
  }

  test("/clerk-webhook: the same svix message is applied once, and one signed 10 minutes ago is refused", async () => {
    const t = setup();
    const secret = webhookSecret();
    process.env.CLERK_WEBHOOK_SECRET = secret;
    const event = {
      type: "user.created",
      data: { id: "user_x", first_name: "A", last_name: "B", primary_email_address_id: "e", email_addresses: [{ id: "e", email_address: "a@example.test" }] },
    };
    const send = async (id: string, when: Date) => {
      const payload = JSON.stringify(event);
      const headers = { "svix-id": id, "svix-timestamp": String(Math.floor(when.getTime() / 1000)), "svix-signature": new Webhook(secret).sign(id, when, payload) };
      return t.fetch("/clerk-webhook", { method: "POST", headers, body: payload });
    };
    expect((await send("msg_1", new Date())).status).toBe(200);
    expect((await send("msg_1", new Date())).status).toBe(200);
    expect(await t.run(async (ctx) => (await ctx.db.query("webhookReceipts").collect()).length)).toBe(1);
    expect((await send("msg_2", new Date(Date.now() - 10 * 60_000))).status).toBe(400);
  });
});

describe("notifier → mock inbox", () => {
  test("/mock-inbox: only the bearer token gets in, and one Idempotency-Key is one message", async () => {
    const t = setup();
    const send = (authorization: string) =>
      t.fetch("/mock-inbox", {
        method: "POST",
        headers: { authorization, "idempotency-key": "err:42", "content-type": "application/json" },
        body: JSON.stringify({ to: "ops@example.test", subject: "LendLoop workflow error", text: "x" }),
      });
    expect((await send("Bearer nope")).status).toBe(401);
    expect((await send("Bearer test-mock-token")).status).toBe(200);
    expect((await send("Bearer test-mock-token")).status).toBe(200);
    expect(await t.run(async (ctx) => (await ctx.db.query("mockInbox").collect()).length)).toBe(1);
  });

  test("/mock-inbox is switched off by leaving MOCK_INBOX_TOKEN unset: it answers 404 and stores nothing", async () => {
    const t = setup();
    delete process.env.MOCK_INBOX_TOKEN;
    try {
      for (const authorization of ["", "Bearer ", "Bearer undefined", "Bearer test-mock-token"]) {
        const response = await t.fetch("/mock-inbox", {
          method: "POST",
          headers: { authorization, "idempotency-key": "err:43", "content-type": "application/json" },
          body: JSON.stringify({ to: "ops@example.test", subject: "s", text: "x" }),
        });
        expect(response.status).toBe(404);
      }
      expect(await t.run(async (ctx) => (await ctx.db.query("mockInbox").collect()).length)).toBe(0);
    } finally {
      process.env.MOCK_INBOX_TOKEN = "test-mock-token";
    }
  });
});
