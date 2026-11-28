import { v } from "convex/values";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";

const TEN_MINUTES = 10 * 60 * 1000;
const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
const ONE_DAY = 24 * 60 * 60 * 1000;

export async function withReceipt<T>(
  ctx: MutationCtx,
  requestId: string,
  work: () => Promise<T>,
): Promise<T> {
  const existing = await ctx.db
    .query("requestReceipts")
    .withIndex("byRequestId", (q) => q.eq("requestId", requestId))
    .unique();
  if (existing) return existing.response as T;
  const response = await work();
  await ctx.db.insert("requestReceipts", {
    requestId,
    receivedAt: Date.now(),
    response,
  });
  return response;
}

export const recordRequest = internalMutation({
  args: { requestId: v.string(), response: v.any() },
  handler: async (ctx, args) => {
    return await withReceipt(ctx, args.requestId, async () => args.response);
  },
});

export const purge = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const receipts = await ctx.db
      .query("requestReceipts")
      .withIndex("byReceivedAt", (q) => q.lt("receivedAt", now - TEN_MINUTES))
      .take(500);
    for (const row of receipts) {
      await ctx.db.delete(row._id);
    }

    const webhooks = await ctx.db
      .query("webhookReceipts")
      .withIndex("byReceivedAt", (q) => q.lt("receivedAt", now - SEVEN_DAYS))
      .take(500);
    for (const row of webhooks) {
      await ctx.db.delete(row._id);
    }

    const inbox = await ctx.db
      .query("mockInbox")
      .withIndex("byAt", (q) => q.lt("at", now - ONE_DAY))
      .take(500);
    for (const row of inbox) {
      await ctx.db.delete(row._id);
    }
  },
});
