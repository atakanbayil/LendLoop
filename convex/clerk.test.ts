import { Webhook } from "svix";
import { describe, expect, test } from "vitest";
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
