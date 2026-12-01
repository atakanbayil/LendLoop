import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { cancelReservations, declineOpenRequests } from "./loans";
import { recordAudit } from "./lib/audit";
import { dropPhoto } from "./lib/photos";
import { canRemoveTool } from "./lib/policy";
import { requireToday } from "./lib/today";
import { adminMutation, adminQuery, fail, refuse } from "./lib/functions";
import { loanStatus } from "./lib/validators";
import { capped } from "./lib/paging";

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
    return await query.order("desc").paginate(capped(args.paginationOpts));
  },
});

export const listUsers = adminQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("users")
      .withIndex("byExternalId")
      .paginate(capped(args.paginationOpts));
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
    refuse(verdict);
    await ctx.db.patch(tool._id, { active: false, removedBy: reason, removedByAdmin: ctx.user._id });
    await dropPhoto(ctx, tool);
    await declineOpenRequests(ctx, tool._id, ctx.user._id);
    await cancelReservations(ctx, tool._id, ctx.user._id);
    await recordAudit(ctx, {
      action: "listing.removed",
      actor: "admin",
      actorId: ctx.user._id,
      targetToolId: tool._id,
      detail: reason,
    });
  },
});

export const setTrustedLender = adminMutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) fail("NOT_FOUND");
    // A repeat is not a change: nothing to patch, nothing to record (ADR-27).
    if (user.trustedLender === args.trusted) return;
    await ctx.db.patch(user._id, { trustedLender: args.trusted });
    await recordAudit(ctx, {
      action: "lender.trust_changed",
      actor: "admin",
      actorId: ctx.user._id,
      targetUserId: user._id,
      from: String(user.trustedLender),
      to: String(args.trusted),
    });
  },
});

/** What the Audit tab names a change made with the deployment key. */
export const DEPLOYMENT_ACTOR = "Deployment (CLI)";

/**
 * Privileged changes, newest first, one page at a time (ADR-27). Names only:
 * the log stores ids, and no email leaves this query.
 */
export const auditLog = adminQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query("auditLog")
      .withIndex("byAt")
      .order("desc")
      .paginate(capped(args.paginationOpts));
    const names = new Map<string, string>();
    const nameOf = async (id: Id<"users"> | Id<"tools"> | undefined) => {
      if (id === undefined) return null;
      if (!names.has(id)) {
        const row = await ctx.db.get(id);
        names.set(id, row?.name ?? "Unknown");
      }
      return names.get(id) ?? null;
    };
    const page = [];
    for (const entry of result.page) {
      page.push({
        _id: entry._id,
        action: entry.action,
        actorName: entry.actor === "deployment" ? DEPLOYMENT_ACTOR : await nameOf(entry.actorId),
        targetName: await nameOf(entry.targetUserId ?? entry.targetToolId),
        from: entry.from ?? null,
        to: entry.to ?? null,
        detail: entry.detail ?? null,
        at: entry.at,
      });
    }
    return { ...result, page };
  },
});

/** How many skipped events the health card counts before it shows "50+". */
export const SKIPPED_SHOWN = 50;

export const automationHealth = adminQuery({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    // Counted up to a threshold only: no unbounded count (ADR-21).
    const skipped = await ctx.db
      .query("outbox")
      .withIndex("byStatus", (q) => q.eq("status", "skipped"))
      .take(SKIPPED_SHOWN + 1);
    // The last five runs, newest first: a fixed window by design.
    const recentRuns = await ctx.db.query("automationRuns").order("desc").take(5);
    // ADR-18: no clock read here. The client decides "missed" from the time of day
    // with lib/automation.isRunMissed and this flag.
    const today = requireToday(args.today);
    // One planned WF2 run a day (plus manual reruns): the day's rows are few.
    const finishedRun = await ctx.db
      .query("automationRuns")
      .withIndex("byDate", (q) => q.eq("date", today))
      .filter((q) => q.neq(q.field("finishedAt"), undefined))
      .first();
    const lastRun = recentRuns.find((run) => run.finishedAt !== undefined) ?? recentRuns[0] ?? null;
    return {
      skipped: { count: Math.min(skipped.length, SKIPPED_SHOWN), more: skipped.length > SKIPPED_SHOWN },
      lastRun: lastRun
        ? {
            runId: lastRun.runId,
            date: lastRun.date,
            finishedAt: lastRun.finishedAt ?? null,
            due: lastRun.due ?? null,
            sent: lastRun.sent ?? null,
            failed: lastRun.failed ?? null,
            uncertain: lastRun.uncertain ?? null,
            hasMore: lastRun.hasMore ?? false,
          }
        : null,
      finishedToday: finishedRun !== null,
    };
  },
});

/** Failed notification events, newest first, one page at a time (ADR-21). */
export const failedEvents = adminQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query("outbox")
      .withIndex("byStatus", (q) => q.eq("status", "failed"))
      .order("desc")
      .paginate(capped(args.paginationOpts));
    return {
      ...result,
      page: result.page.map((event) => ({
        eventId: event.eventId,
        type: event.type,
        lastError: event.lastError ?? null,
        createdAt: event.createdAt,
        loanId: event.loanId,
      })),
    };
  },
});

/** Reminders that need a look (failed or uncertain), latest lease first, one page at a time. */
export const problemReminders = adminQuery({
  args: { status: v.union(v.literal("failed"), v.literal("uncertain")), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query("reminders")
      .withIndex("byStatusLease", (q) => q.eq("status", args.status))
      .order("desc")
      .paginate(capped(args.paginationOpts));
    return {
      ...result,
      page: result.page.map((reminder) => ({
        key: reminder.key,
        detail: reminder.detail ?? null,
        updatedAt: reminder.updatedAt,
        loanId: reminder.loanId,
      })),
    };
  },
});
