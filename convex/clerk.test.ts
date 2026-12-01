import { Webhook } from "svix";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { expectCode, setup } from "./test.helpers";

function webhookSecret() {
  const raw = new Uint8Array(24);
  for (let index = 0; index < raw.length; index += 1) raw[index] = index + 3;
  let binary = "";
  for (const byte of raw) binary += String.fromCharCode(byte);
  return `wh${"sec_"}${btoa(binary)}`;
}

function signed(secret: string, id: string, event: unknown, when = new Date()) {
  const payload = JSON.stringify(event);
  const signature = new Webhook(secret).sign(id, when, payload);
  return {
    payload,
    headers: {
      "svix-id": id,
      "svix-timestamp": String(Math.floor(when.getTime() / 1000)),
      "svix-signature": signature,
    },
  };
}

const created = {
  type: "user.created",
  data: {
    id: "user_clerk",
    first_name: "Ayse",
    last_name: "Yilmaz",
    primary_email_address_id: "em_1",
    email_addresses: [{ id: "em_1", email_address: "ayse@example.test" }],
  },
};

afterEach(() => {
  vi.useRealTimers();
});

describe("clerk sync", () => {
  test("T-CLERK-1 same svix id is applied once", async () => {
    const t = setup();
    const secret = webhookSecret();
    process.env.CLERK_WEBHOOK_SECRET = secret;
    const message = signed(secret, "msg_1", created);
    const first = await t.fetch("/clerk-webhook", {
      method: "POST",
      headers: message.headers,
      body: message.payload,
    });
    const second = await t.fetch("/clerk-webhook", {
      method: "POST",
      headers: message.headers,
      body: message.payload,
    });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const users = await t.run(async (ctx) => ctx.db.query("users").take(10));
    expect(users).toHaveLength(1);
  });

  test("T-CLERK-2 an older update is ignored", async () => {
    const t = setup();
    await t.mutation(internal.users.applyClerkEvent, {
      svixId: "msg_new",
      version: 2_000,
      type: "user.created",
      data: created.data,
    });
    const result = await t.mutation(internal.users.applyClerkEvent, {
      svixId: "msg_old",
      version: 1_000,
      type: "user.updated",
      data: { ...created.data, first_name: "Old" },
    });
    expect(result).toMatchObject({ applied: false, reason: "stale" });
    const user = await t.run(async (ctx) => ctx.db.query("users").take(1));
    expect(user[0]?.name).toBe("Ayse Yilmaz");
  });

  test("T-CLERK-3 a delete wins over a later update", async () => {
    const t = setup();
    await t.mutation(internal.users.applyClerkEvent, {
      svixId: "msg_create",
      version: 1_000,
      type: "user.created",
      data: created.data,
    });
    await t.mutation(internal.users.applyClerkEvent, {
      svixId: "msg_delete",
      version: 3_000,
      type: "user.deleted",
      data: { id: "user_clerk" },
    });
    const late = await t.mutation(internal.users.applyClerkEvent, {
      svixId: "msg_late",
      version: 4_000,
      type: "user.updated",
      data: { ...created.data, first_name: "Late" },
    });
    expect(late).toMatchObject({ applied: false, reason: "tombstone" });
    const user = await t.run(async (ctx) => ctx.db.query("users").take(1));
    expect(user[0]?.deletedAt).toBeTypeOf("number");
    expect(user[0]?.email).toBeUndefined();
  });

  // Svix signs every delivery attempt with the attempt's time; retries run for
  // about a day. The order of two updates is Clerk's updated_at, not delivery.
  test("T-CLERK-7 a late retry of an older update does not overwrite a newer email", async () => {
    const t = setup();
    const secret = webhookSecret();
    process.env.CLERK_WEBHOOK_SECRET = secret;
    vi.useFakeTimers();
    const deliver = async (id: string, event: unknown) => {
      const message = signed(secret, id, event, new Date());
      const response = await t.fetch("/clerk-webhook", { method: "POST", headers: message.headers, body: message.payload });
      expect(response.status).toBe(200);
    };
    const withEmail = (email: string, updatedAt: number) => ({
      ...created.data,
      updated_at: updatedAt,
      email_addresses: [{ id: "em_1", email_address: email }],
    });
    vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
    await deliver("msg_created", { type: "user.created", data: withEmail("first@example.test", Date.parse("2026-12-01T09:00:00Z")) });
    // Update A (10:05) fails to deliver; update B (10:10) arrives at once.
    vi.setSystemTime(new Date("2026-12-01T10:10:00Z"));
    await deliver("msg_b", { type: "user.updated", data: withEmail("newest@example.test", Date.parse("2026-12-01T10:10:00Z")) });
    // Two hours later Svix retries A, signed with the retry's time.
    vi.setSystemTime(new Date("2026-12-01T12:10:00Z"));
    await deliver("msg_a", { type: "user.updated", data: withEmail("older@example.test", Date.parse("2026-12-01T10:05:00Z")) });
    const users = await t.run(async (ctx) => ctx.db.query("users").take(10));
    expect(users.map((user) => user.email)).toEqual(["newest@example.test"]);
  });

  test("T-CLERK-4 a bad svix signature writes nothing", async () => {
    const t = setup();
    process.env.CLERK_WEBHOOK_SECRET = webhookSecret();
    const response = await t.fetch("/clerk-webhook", {
      method: "POST",
      headers: {
        "svix-id": "msg_bad",
        "svix-timestamp": String(Math.floor(Date.now() / 1000)),
        "svix-signature": "v1,not-a-real-signature",
      },
      body: JSON.stringify(created),
    });
    expect(response.status).toBe(400);
    const users = await t.run(async (ctx) => ctx.db.query("users").take(10));
    expect(users).toHaveLength(0);
  });

  test("T-CLERK-6 user.merged is ignored", async () => {
    const t = setup();
    const secret = webhookSecret();
    process.env.CLERK_WEBHOOK_SECRET = secret;
    const message = signed(secret, "msg_merged", {
      type: "user.merged",
      data: { other: "user_other" },
    });
    const response = await t.fetch("/clerk-webhook", {
      method: "POST",
      headers: message.headers,
      body: message.payload,
    });
    expect(response.status).toBe(200);
    const users = await t.run(async (ctx) => ctx.db.query("users").take(10));
    expect(users).toHaveLength(0);
  });
});

// Locally, Clerk (in the cloud) cannot reach a local Convex, so no webhook
// arrives. The first signed-in call creates the user from the session token,
// whose email and name claims are added in Clerk (README, Quick start). The
// webhook stays the source of updates and deletions (ADR-03, ADR-26).
describe("provisioning without the webhook", () => {
  const token = { subject: "user_local", issuer: "https://clerk.test", email: "local@example.test", name: "Lale Local" };

  test("T-CLERK-8 the first signed-in call creates the user from the session token, and setRole finds it", async () => {
    const t = setup();
    const signedIn = t.withIdentity(token);
    expect(await signedIn.query(api.users.me, {})).toBeNull();
    await expectCode(signedIn.query(api.tools.list, { today: "2026-12-01", paginationOpts: { numItems: 10, cursor: null } }), "NOT_PROVISIONED");

    await signedIn.mutation(api.users.ensure, {});
    await signedIn.mutation(api.users.ensure, {});
    expect(await signedIn.query(api.users.me, {})).toEqual({ name: "Lale Local", role: "user", trustedLender: false });
    await t.mutation(internal.users.setRole, { email: "local@example.test", role: "admin" });
    expect((await signedIn.query(api.users.me, {}))?.role).toBe("admin");
    expect(await t.run(async (ctx) => (await ctx.db.query("users").collect()).length)).toBe(1);
  });

  test("T-CLERK-9 a session token without an email claim creates nothing and says what to configure", async () => {
    const t = setup();
    const signedIn = t.withIdentity({ subject: "user_local", issuer: "https://clerk.test" });
    await expectCode(signedIn.mutation(api.users.ensure, {}), "NOT_PROVISIONED");
    expect(await t.run(async (ctx) => ctx.db.query("users").collect())).toEqual([]);
  });

  test("T-CLERK-10 a webhook update still wins over a user created from the token", async () => {
    const t = setup();
    await t.withIdentity(token).mutation(api.users.ensure, {});
    await t.mutation(internal.users.applyClerkEvent, {
      svixId: "msg_update",
      version: 1_700_000_000_000,
      type: "user.updated",
      data: { ...created.data, id: "user_local", email_addresses: [{ id: "em_1", email_address: "new@example.test" }] },
    });
    const row = await t.run(async (ctx) => ctx.db.query("users").withIndex("byExternalId", (q) => q.eq("externalId", "user_local")).unique());
    expect(row?.email).toBe("new@example.test");
  });

  test("T-CLERK-11 a deleted user is not brought back by the token", async () => {
    const t = setup();
    await t.mutation(internal.users.applyClerkEvent, { svixId: "msg_delete", version: 1_700_000_000_000, type: "user.deleted", data: { id: "user_local" } });
    await expectCode(t.withIdentity(token).mutation(api.users.ensure, {}), "NOT_PROVISIONED");
    const row = await t.run(async (ctx) => ctx.db.query("users").withIndex("byExternalId", (q) => q.eq("externalId", "user_local")).unique());
    expect(row).toMatchObject({ deletedAt: expect.any(Number) });
    expect(row?.email).toBeUndefined();
  });
});
