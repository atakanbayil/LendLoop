import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { isISODate } from "./lib/dates";
import { fail } from "./lib/functions";

export const setLoanDates = internalMutation({
  args: {
    loanId: v.id("loans"),
    startDate: v.string(),
    endDate: v.string(),
  },
  handler: async (ctx, args) => {
    if (process.env.ALLOW_TEST_HELPERS !== "true") {
      fail("FORBIDDEN");
    }
    if (!isISODate(args.startDate) || !isISODate(args.endDate)) {
      fail("INVALID_INPUT", "Use a real calendar date");
    }
    const loan = await ctx.db.get(args.loanId);
    if (!loan) fail("NOT_FOUND");
    await ctx.db.patch(loan._id, {
      startDate: args.startDate,
      endDate: args.endDate,
    });
  },
});
