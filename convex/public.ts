import { v } from "convex/values";
import { appToday } from "./lib/dates";
import { publicQuery } from "./lib/functions";
import { category } from "./lib/validators";

export const listAvailableTools = publicQuery({
  args: { category: v.optional(category) },
  handler: async (ctx, args) => {
    const today = appToday();
    const tools = args.category
      ? await ctx.db
          .query("tools")
          .withIndex("byActiveCategory", (q) =>
            q.eq("active", true).eq("category", args.category!),
          )
          .take(200)
      : await ctx.db
          .query("tools")
          .withIndex("byActiveCategory", (q) => q.eq("active", true))
          .take(200);

    const approved = await ctx.db
      .query("loans")
      .withIndex("byStatusStart", (q) =>
        q.eq("status", "approved").lte("startDate", today),
      )
      .take(500);
    const onLoan = new Set(
      approved
        .filter((loan) => loan.endDate >= today)
        .map((loan) => loan.toolId),
    );

    return tools
      .filter((tool) => !onLoan.has(tool._id))
      .map((tool) => ({
        _id: tool._id,
        name: tool.name,
        category: tool.category,
      }));
  },
});
