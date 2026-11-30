import { Webhook } from "svix";
import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import { setup } from "./test.helpers";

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
