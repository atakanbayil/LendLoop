import { v } from "convex/values";
import { internalMutation } from "./_generated/server";

const ONE_DAY = 24 * 60 * 60 * 1000;

export const deliver = internalMutation({
  args: {
    idempotencyKey: v.string(),
    to: v.string(),
    subject: v.string(),
    text: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("mockInbox")
      .withIndex("byKey", (q) => q.eq("idempotencyKey", args.idempotencyKey))
      .unique();
    if (existing && now - existing.at < ONE_DAY) return { id: existing._id };
    if (existing) {
      await ctx.db.patch(existing._id, {
        to: args.to,
        subject: args.subject,
        text: args.text,
        at: now,
      });
      return { id: existing._id };
    }
    const id = await ctx.db.insert("mockInbox", { ...args, at: now });
    return { id };
  },
});
