import { v } from "convex/values";
import type { MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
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

/** Rows deleted per table per transaction before the job schedules its next page. */
const PURGE_PAGE_SIZE = 500;

/**
 * Deletes expired receipts and mock inbox rows. Each table is drained page by
 * page; the job reschedules itself with a cursor and the same cut-off time
 * until every table is done (ADR-21).
 */
export const purge = internalMutation({
  args: {
    table: v.optional(v.union(v.literal("requestReceipts"), v.literal("webhookReceipts"), v.literal("mockInbox"))),
    cursor: v.optional(v.string()),
    now: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const table = args.table ?? "requestReceipts";
    const cursor = args.cursor ?? null;
    const opts = { numItems: PURGE_PAGE_SIZE, cursor };
    const page =
      table === "requestReceipts"
        ? await ctx.db.query("requestReceipts").withIndex("byReceivedAt", (q) => q.lt("receivedAt", now - TEN_MINUTES)).paginate(opts)
        : table === "webhookReceipts"
          ? await ctx.db.query("webhookReceipts").withIndex("byReceivedAt", (q) => q.lt("receivedAt", now - SEVEN_DAYS)).paginate(opts)
          : await ctx.db.query("mockInbox").withIndex("byAt", (q) => q.lt("at", now - ONE_DAY)).paginate(opts);
    for (const row of page.page) await ctx.db.delete(row._id);
    const next = !page.isDone
      ? { table, cursor: page.continueCursor, now }
      : table === "requestReceipts"
        ? { table: "webhookReceipts" as const, now }
        : table === "webhookReceipts"
          ? { table: "mockInbox" as const, now }
          : null;
    if (next) await ctx.scheduler.runAfter(0, internal.receipts.purge, next);
    return { table, deleted: page.page.length };
  },
});
