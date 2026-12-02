import { v } from "convex/values";
import { NonRetryableError, vOnCompleteValidator, Workpool } from "@convex-dev/workpool";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { signHex } from "./lib/hmac";

export const notifyPool = new Workpool(components.notifyPool, {
  maxParallelism: 2,
  retryActionsByDefault: true,
  defaultRetryBehavior: {
    maxAttempts: 4,
    initialBackoffMs: 1000,
    base: 2,
  },
});

export async function enqueueEvent(
  ctx: MutationCtx,
  args: {
    type: Doc<"outbox">["type"];
    loan: Doc<"loans">;
    recipientId: Id<"users">;
  },
) {
  const now = Date.now();
  const eventId = crypto.randomUUID();
  await ctx.db.insert("outbox", {
    eventId,
    type: args.type,
    loanId: args.loan._id,
    recipientId: args.recipientId,
    status: "pending",
    createdAt: now,
    updatedAt: now,
  });
  await notifyPool.enqueueAction(
    ctx,
    internal.outbox.sendEvent,
    { eventId },
    {
      onComplete: internal.outbox.onSendComplete,
      context: { eventId },
    },
  );
  return eventId;
}

export const loadForSend = internalQuery({
  args: { eventId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("outbox")
      .withIndex("byEventId", (q) => q.eq("eventId", args.eventId))
      .unique();
    if (!row) return { outcome: "missing" as const };
    if (row.status === "sent") return { outcome: "already_sent" as const };
    const loan = await ctx.db.get(row.loanId);
    const recipient = await ctx.db.get(row.recipientId);
    if (!loan || !recipient || recipient.deletedAt !== undefined) {
      return { outcome: "skip" as const, reason: "recipient deleted" };
    }
    if (!recipient.email) {
      return { outcome: "skip" as const, reason: "recipient has no email" };
    }
    return {
      outcome: "send" as const,
      eventId: row.eventId,
      type: row.type,
      toolName: loan.toolName,
      startDate: loan.startDate,
      endDate: loan.endDate,
      to: recipient.email,
    };
  },
});

function eventBody(payload: {
  ts: number;
  eventId: string;
  type: string;
  toolName: string;
  startDate: string;
  endDate: string;
  to: string;
}): string {
  return JSON.stringify({
    ts: payload.ts,
    eventId: payload.eventId,
    type: payload.type,
    toolName: payload.toolName,
    startDate: payload.startDate,
    endDate: payload.endDate,
    to: payload.to,
  });
}

export const sendEvent = internalAction({
  args: { eventId: v.string() },
  handler: async (ctx, args) => {
    const loaded = await ctx.runQuery(internal.outbox.loadForSend, {
      eventId: args.eventId,
    });
    if (loaded.outcome === "already_sent" || loaded.outcome === "missing") {
      return { skipped: true };
    }
    if (loaded.outcome === "skip") {
      throw new NonRetryableError(loaded.reason);
    }

    const secret = process.env.HMAC_SECRET_OUT;
    const url = process.env.N8N_WF1_URL;
    if (!secret || !url) throw new Error("notifier is not configured");

    const body = eventBody({ ...loaded, ts: Date.now() });
    const signature = await signHex(secret, body);
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-signature": `sha256=${signature}`,
        },
        body,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : "network");
    }

    if (response.status >= 400 && response.status < 500) {
      throw new NonRetryableError(`notifier ${response.status}`);
    }
    if (!response.ok) throw new Error(`notifier ${response.status}`);
    return { sent: true };
  },
});

/**
 * The reason a send failed, as an admin should read it. The workpool hands a
 * retryable failure over as the runtime prints it, "Uncaught Error: notifier 500"
 * followed by the stack ("at handler (../../convex/outbox.ts:140:24)"); only the
 * message is kept. A NonRetryableError already arrives as its bare message.
 */
export function failureReason(error: string): string {
  const message = error
    .split("\n")[0]
    .replace(/^Uncaught \w*Error: /, "")
    .replace(/\s+at \S+ \([^)]*\)$/, "")
    .trim();
  return message || "unknown error";
}

export const onSendComplete = internalMutation({
  args: vOnCompleteValidator(v.object({ eventId: v.string() })),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("outbox")
      .withIndex("byEventId", (q) => q.eq("eventId", args.context.eventId))
      .unique();
    if (!row || row.status === "sent") return;

    const now = Date.now();
    if (args.result.kind === "success") {
      await ctx.db.patch(row._id, { status: "sent", updatedAt: now });
      return;
    }
    if (args.result.kind === "canceled") {
      await ctx.db.patch(row._id, {
        status: "failed",
        lastError: "canceled",
        updatedAt: now,
      });
      return;
    }
    const error = failureReason(args.result.error ?? "");
    if (error.startsWith("recipient")) {
      await ctx.db.patch(row._id, {
        status: "skipped",
        lastError: error,
        updatedAt: now,
      });
      return;
    }
    await ctx.db.patch(row._id, {
      status: "failed",
      lastError: error,
      updatedAt: now,
    });
  },
});
