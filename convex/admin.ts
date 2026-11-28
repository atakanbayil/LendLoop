import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { cancelReservations, declineOpenRequests } from "./loans";
import { reenqueue } from "./outbox";
import { canRemoveTool } from "./lib/policy";
import { requireToday } from "./lib/today";
import { adminMutation, adminQuery, fail } from "./lib/functions";
import { loanStatus } from "./lib/validators";

export const allLoans = adminQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(loanStatus),
  },
  handler: async (ctx, args) => {
    const query = args.status
      ? ctx.db
          .query("loans")
          .withIndex("byStatusStart", (q) => q.eq("status", args.status!))
      : ctx.db.query("loans");
    return await query.order("desc").paginate(args.paginationOpts);
  },
});

export const listUsers = adminQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("users")
      .withIndex("byExternalId")
      .paginate(args.paginationOpts);
    return {
      ...page,
      page: page.page.map((user) => ({
        _id: user._id,
        name: user.name,
        role: user.role,
        trustedLender: user.trustedLender,
        deletedAt: user.deletedAt ?? null,
      })),
    };
  },
});

export const removeListing = adminMutation({
  args: { toolId: v.id("tools"), reason: v.string() },
  handler: async (ctx, args) => {
    const reason = args.reason.trim();
    if (reason.length < 1 || reason.length > 200) {
      fail("INVALID_INPUT", "Give a short reason");
    }
    const tool = await ctx.db.get(args.toolId);
    if (!tool) fail("NOT_FOUND");
    const verdict = canRemoveTool({ actor: { id: ctx.user._id, role: ctx.user.role }, tool });
    if (!verdict.ok) fail(verdict.code, verdict.reason);
    await ctx.db.patch(tool._id, { active: false, removedBy: reason });
    await declineOpenRequests(ctx, tool._id, ctx.user._id);
    await cancelReservations(ctx, tool._id, ctx.user._id);
  },
});

export const setTrustedLender = adminMutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) fail("NOT_FOUND");
    await ctx.db.patch(user._id, { trustedLender: args.trusted });
  },
});

export const retryEvent = adminMutation({
  args: { eventId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("outbox")
      .withIndex("byEventId", (q) => q.eq("eventId", args.eventId))
      .unique();
    if (!row) fail("NOT_FOUND");
    if (row.status !== "failed") fail("INVALID_STATE");
    await ctx.db.patch(row._id, { status: "pending", updatedAt: Date.now() });
    await reenqueue(ctx, row.eventId);
  },
});

export const automationHealth = adminQuery({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    const failedEvents = await ctx.db
      .query("outbox")
      .withIndex("byStatus", (q) => q.eq("status", "failed"))
      .take(50);
    const skippedEvents = await ctx.db
      .query("outbox")
      .withIndex("byStatus", (q) => q.eq("status", "skipped"))
      .take(50);
    const failedReminders = await ctx.db
      .query("reminders")
      .withIndex("byStatusLease", (q) => q.eq("status", "failed"))
      .take(50);
    const uncertainReminders = await ctx.db
      .query("reminders")
      .withIndex("byStatusLease", (q) => q.eq("status", "uncertain"))
      .take(50);
    const recentRuns = await ctx.db.query("automationRuns").order("desc").take(5);
    // D-13: no clock read here. The client decides "missed" from the time of day
    // with lib/automation.isRunMissed and this flag.
    const today = requireToday(args.today);
    const todayRuns = await ctx.db
      .query("automationRuns")
      .withIndex("byDate", (q) => q.eq("date", today))
      .take(20);
    const finishedToday = todayRuns.some((run) => run.finishedAt !== undefined);
    const lastRun = recentRuns.find((run) => run.finishedAt !== undefined) ?? recentRuns[0] ?? null;
    return {
      failedEvents: failedEvents.map((event) => ({
        eventId: event.eventId,
        type: event.type,
        lastError: event.lastError ?? null,
        createdAt: event.createdAt,
        loanId: event.loanId,
      })),
      skippedCount: skippedEvents.length,
      failedReminders: failedReminders.map((reminder) => ({
        key: reminder.key,
        detail: reminder.detail ?? null,
        updatedAt: reminder.updatedAt,
        loanId: reminder.loanId,
      })),
      uncertainReminders: uncertainReminders.map((reminder) => ({
        key: reminder.key,
        detail: reminder.detail ?? null,
        updatedAt: reminder.updatedAt,
        loanId: reminder.loanId,
      })),
      lastRun: lastRun
        ? {
            runId: lastRun.runId,
            date: lastRun.date,
            finishedAt: lastRun.finishedAt ?? null,
            due: lastRun.due ?? null,
            sent: lastRun.sent ?? null,
            failed: lastRun.failed ?? null,
            uncertain: lastRun.uncertain ?? null,
          }
        : null,
      finishedToday,
    };
  },
});
