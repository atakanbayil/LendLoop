import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { availabilityOf } from "./lib/availability";
import { photoOf } from "./lib/photos";
import { appTimeZone } from "./lib/dates";
import { publicQuery } from "./lib/functions";
import { requireToday } from "./lib/today";
import { activeTools } from "./tools";
import { category } from "./lib/validators";
import { capped } from "./lib/paging";

export const listAvailableTools = publicQuery({
  args: { category: v.optional(category), today: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const today = requireToday(args.today);
    // Pages over active tools by index (ADR-21). "Available today" depends on
    // each tool's open loan, which no index expresses, so it is filtered inside
    // the page: a page can hold fewer rows than asked for, even none, while
    // isDone is false. The client keeps loading until isDone.
    const result = await activeTools(ctx, args.category).paginate(capped(args.paginationOpts));

    // "Available" means a request could be approved today (ADR-16). Name, category
    // and the photo with its seed credit (ADR-25, a deliberate deviation from the
    // brief); the id is the list key. Owner details, dates, badges and phases stay
    // behind sign-in.
    const rows = [];
    for (const tool of result.page) {
      const { available } = await availabilityOf(ctx, tool, today);
      if (available) {
        rows.push({ _id: tool._id, name: tool.name, category: tool.category, image: await photoOf(ctx, tool) });
      }
    }
    return { ...result, page: rows };
  },
});

/** The one timezone that defines "today" (ADR-08). The client uses it to compute the query argument. */
export const timeZone = publicQuery({
  args: {},
  handler: async () => appTimeZone(),
});
