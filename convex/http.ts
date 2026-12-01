import { Webhook } from "svix";
import { z } from "zod";
import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { constantTimeEqual } from "./lib/hmac";
import { json, readSigned } from "./lib/http";

const http = httpRouter();

const dueSchema = z
  .object({
    ts: z.number(),
    requestId: z.string().min(1),
    runId: z.string().min(1),
    // Later pages of one run: the previous page's cursor and the run's `today`.
    cursor: z.string().min(1).optional(),
    today: z.string().optional(),
  })
  .strict();

const claimSchema = z
  .object({
    ts: z.number(),
    requestId: z.string().min(1),
    runId: z.string().min(1),
    reminderKey: z.string().min(1),
    loanId: z.string().min(1),
  })
  .strict();

const ackSchema = z
  .object({
    ts: z.number(),
    requestId: z.string().min(1),
    reminderKey: z.string().min(1),
    status: z.enum(["sent", "failed"]),
    detail: z.string().optional(),
  })
  .strict();

const finishSchema = z
  .object({
    ts: z.number(),
    requestId: z.string().min(1),
    runId: z.string().min(1),
    due: z.number(),
    sent: z.number(),
    failed: z.number(),
    uncertain: z.number(),
    hasMore: z.boolean().optional(),
  })
  .strict();

const inboxSchema = z
  .object({
    from: z.string().optional(),
    to: z.union([z.string(), z.array(z.string()).min(1)]),
    subject: z.string(),
    text: z.string(),
  })
  .strict();

http.route({
  path: "/reminders/due",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const parsed = await readSigned(request, dueSchema);
    if (!parsed.ok) return parsed.response;
    const result = await ctx.runMutation(internal.reminders.due, parsed.data);
    return json(result.status, result.body);
  }),
});

http.route({
  path: "/reminders/claim",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const parsed = await readSigned(request, claimSchema);
    if (!parsed.ok) return parsed.response;
    const result = await ctx.runMutation(internal.reminders.claim, parsed.data);
    return json(result.status, result.body);
  }),
});

http.route({
  path: "/reminders/ack",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const parsed = await readSigned(request, ackSchema);
    if (!parsed.ok) return parsed.response;
    const result = await ctx.runMutation(internal.reminders.ack, parsed.data);
    return json(result.status, result.body);
  }),
});

http.route({
  path: "/reminders/finish",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const parsed = await readSigned(request, finishSchema);
    if (!parsed.ok) return parsed.response;
    const result = await ctx.runMutation(internal.reminders.finish, parsed.data);
    return json(result.status, result.body);
  }),
});

http.route({
  path: "/clerk-webhook",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const text = await request.text();
    const secret = process.env.CLERK_WEBHOOK_SECRET;
    if (!secret) return json(500, { error: "not_configured" });
    const svixId = request.headers.get("svix-id") ?? "";
    const svixTimestamp = request.headers.get("svix-timestamp") ?? "";
    const svixSignature = request.headers.get("svix-signature") ?? "";
    try {
      const webhook = new Webhook(secret);
      webhook.verify(text, {
        "svix-id": svixId,
        "svix-timestamp": svixTimestamp,
        "svix-signature": svixSignature,
      });
    } catch {
      return json(400, { error: "bad_signature" });
    }
    let event: { type?: string; data?: unknown };
    try {
      event = JSON.parse(text) as { type?: string; data?: unknown };
    } catch {
      return json(400, { error: "bad_request" });
    }
    // Delivery time; applyClerkEvent prefers the user's own updated_at (ADR-03).
    const version = Number(svixTimestamp) * 1000;
    if (!svixId || !Number.isFinite(version)) {
      return json(400, { error: "bad_request" });
    }
    await ctx.runMutation(internal.users.applyClerkEvent, {
      svixId,
      version,
      type: event.type ?? "",
      data: event.data ?? {},
    });
    return json(200, { ok: true });
  }),
});

http.route({
  path: "/mock-inbox",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    // The demo's stand-in for a mail provider. Unset MOCK_INBOX_TOKEN switches it
    // off: the route then answers like a path that does not exist.
    const token = process.env.MOCK_INBOX_TOKEN;
    if (!token) return json(404, { error: "not_found" });
    const authorization = request.headers.get("authorization") ?? "";
    if (!(await constantTimeEqual(authorization, `Bearer ${token}`))) {
      return json(401, { error: "unauthorized" });
    }
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey) return json(400, { error: "bad_request" });
    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return json(400, { error: "bad_request" });
    }
    const parsed = inboxSchema.safeParse(payload);
    if (!parsed.success) return json(400, { error: "bad_request" });
    const to = Array.isArray(parsed.data.to) ? parsed.data.to[0] : parsed.data.to;
    const stored = await ctx.runMutation(internal.mockInbox.deliver, {
      idempotencyKey,
      to,
      subject: parsed.data.subject,
      text: parsed.data.text,
    });
    return json(200, { id: stored.id });
  }),
});

export default http;
