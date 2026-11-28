import { v } from "convex/values";
import { availabilityOf } from "./lib/availability";
import { appTimeZone } from "./lib/dates";
import { publicQuery } from "./lib/functions";
import { requireToday } from "./lib/today";
import { category } from "./lib/validators";

export const listAvailableTools = publicQuery({
  args: { category: v.optional(category), today: v.string() },
  handler: async (ctx, args) => {
    const today = requireToday(args.today);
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

    // "Available" means a request could be approved today (D-05). Owner details,
    // dates and phases stay off the public page (T-1).
    const rows = [];
    for (const tool of tools) {
      const { available } = await availabilityOf(ctx, tool, today);
      if (available) {
        rows.push({ _id: tool._id, name: tool.name, category: tool.category });
      }
    }
    return rows;
  },
});

/** The one timezone that defines "today" (D-06). The client uses it to compute the query argument. */
export const timeZone = publicQuery({
  args: {},
  handler: async () => appTimeZone(),
});
