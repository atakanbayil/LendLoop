import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { withReceipt } from "./receipts";
import { appToday, isBefore, isISODate, isWithinOneDay } from "./lib/dates";

export const LEASE_MS = 15 * 60 * 1000;

/** Overdue loans per `due` page. WF2 follows the cursor until isDone (ADR-21). */
export const DUE_PAGE_SIZE = 100;

function httpResult(status: number, body: unknown) {
  return { status, body };
}

function keyDate(key: string): string | null {
  const match = /^rem:[^:]+:(\d{4}-\d{2}-\d{2})$/.exec(key);
  return match?.[1] ?? null;
}

function notifierIsIdempotent(): boolean {
  return process.env.NOTIFIER_IDEMPOTENT !== "false";
}

export const due = internalMutation({
  args: {
    requestId: v.string(),
    runId: v.string(),
    ts: v.number(),
    /** Continue after the previous page of this run. */
    cursor: v.optional(v.string()),
    /** The `today` of the run's first page, so every page reads the same range. */
    today: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (args.today !== undefined && (!isISODate(args.today) || !isWithinOneDay(appToday(), args.today))) {
      return httpResult(400, { error: "bad_request" });
    }
    // No request receipt here: `due` is a read whose only writes (the run row,
    // skipped reminders) are keyed and idempotent, so a repeat recomputes the
    // same page instead of replaying a stored response. Storing it would keep
    // borrower email addresses in requestReceipts (data minimisation, SECURITY.md).
    const today = args.today ?? appToday();
    const now = Date.now();
    const existingRun = await ctx.db
      .query("automationRuns")
      .withIndex("byRunId", (q) => q.eq("runId", args.runId))
      .unique();
    if (!existingRun) {
      await ctx.db.insert("automationRuns", {
        runId: args.runId,
        date: today,
        startedAt: now,
      });
    }

    // One page of overdue loans. The old version re-read the same first 100
    // on every call, so a 101st loan was never reached; the cursor moves on.
    const page = await ctx.db
      .query("loans")
      .withIndex("byStatusEnd", (q) =>
        // Index bound: ISO days sort as strings (lib/dates.ts), so lt is isBefore.
        q.eq("status", "approved").lt("endDate", today),
      )
      .paginate({ numItems: DUE_PAGE_SIZE, cursor: args.cursor ?? null });

    const items = [];
    for (const loan of page.page) {
      const key = `rem:${loan._id}:${today}`;
      const reminder = await ctx.db
        .query("reminders")
        .withIndex("byKey", (q) => q.eq("key", key))
        .unique();
      if (reminder?.status === "sent") continue;
      if (
        reminder?.status === "claimed" &&
        reminder.leaseUntil !== undefined &&
        reminder.leaseUntil > now
      ) {
        continue;
      }
      const borrower = await ctx.db.get(loan.borrowerId);
      if (!borrower || borrower.deletedAt !== undefined || !borrower.email) {
        const detail = !borrower || borrower.deletedAt !== undefined
          ? "account deleted"
          : "no email";
        if (!reminder) {
          await ctx.db.insert("reminders", {
            key,
            loanId: loan._id,
            date: today,
            status: "skipped",
            detail,
            updatedAt: now,
          });
        } else if (reminder.status !== "skipped") {
          await ctx.db.patch(reminder._id, {
            status: "skipped",
            detail,
            updatedAt: now,
          });
        }
        continue;
      }
      items.push({
        loanId: loan._id,
        reminderKey: key,
        to: borrower.email,
        toolName: loan.toolName,
        endDate: loan.endDate,
      });
    }

    return httpResult(200, {
      today,
      items,
      cursor: page.continueCursor,
      isDone: page.isDone,
    });
  },
});

export const claim = internalMutation({
  args: {
    requestId: v.string(),
    runId: v.string(),
    reminderKey: v.string(),
    loanId: v.string(),
    ts: v.number(),
  },
  handler: async (ctx, args) => {
    const loanId = ctx.db.normalizeId("loans", args.loanId);
    if (loanId === null) return httpResult(400, { error: "bad_request" });
    return await withReceipt(ctx, args.requestId, async () => {
      const today = appToday();
      const loan = await ctx.db.get(loanId);
      const overdue = Boolean(
        loan && loan.status === "approved" && isBefore(loan.endDate, today),
      );
      const expectedKey = loan ? `rem:${loan._id}:${today}` : "";
      if (
        !overdue ||
        !loan ||
        keyDate(args.reminderKey) !== today ||
        args.reminderKey !== expectedKey
      ) {
        return httpResult(200, { claimed: false, status: "not_due" });
      }

      const now = Date.now();
      const row = await ctx.db
        .query("reminders")
        .withIndex("byKey", (q) => q.eq("key", args.reminderKey))
        .unique();

      const claimRow = async () => {
        const fields = {
          status: "claimed" as const,
          leaseUntil: now + LEASE_MS,
          runId: args.runId,
          updatedAt: now,
        };
        if (row) {
          await ctx.db.patch(row._id, fields);
        } else {
          await ctx.db.insert("reminders", {
            key: args.reminderKey,
            loanId: loan._id as Id<"loans">,
            date: today,
            ...fields,
          });
        }
        return httpResult(200, { claimed: true, status: "claimed" });
      };

      if (!row) return await claimRow();
      if (row.status === "sent" || row.status === "skipped") {
        return httpResult(200, { claimed: false, status: row.status });
      }
      if (row.runId === args.runId) return await claimRow();
      if (row.status === "failed") return await claimRow();

      const leaseExpired =
        row.leaseUntil !== undefined && row.leaseUntil <= now;
      if (row.status === "claimed" && !leaseExpired) {
        return httpResult(200, { claimed: false, status: "claimed" });
      }
      if ((row.status === "claimed" && leaseExpired) || row.status === "uncertain") {
        if (notifierIsIdempotent()) return await claimRow();
        await ctx.db.patch(row._id, {
          status: "uncertain",
          detail: "lease expired without an idempotent notifier",
          updatedAt: now,
        });
        return httpResult(200, { claimed: false, status: "uncertain" });
      }
      return httpResult(200, { claimed: false, status: row.status });
    });
  },
});

export const ack = internalMutation({
  args: {
    requestId: v.string(),
    reminderKey: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    detail: v.optional(v.string()),
    ts: v.number(),
  },
  handler: async (ctx, args) => {
    return await withReceipt(ctx, args.requestId, async () => {
      const row = await ctx.db
        .query("reminders")
        .withIndex("byKey", (q) => q.eq("key", args.reminderKey))
        .unique();
      if (!row) return httpResult(404, { error: "not_found" });
      if (row.status === "sent") return httpResult(200, { status: "sent" });
      await ctx.db.patch(row._id, {
        status: args.status,
        detail: args.detail,
        updatedAt: Date.now(),
      });
      return httpResult(200, { status: args.status });
    });
  },
});

export const finish = internalMutation({
  args: {
    requestId: v.string(),
    runId: v.string(),
    due: v.number(),
    sent: v.number(),
    failed: v.number(),
    uncertain: v.number(),
    /** WF2 stopped at its page limit with loans left (ADR-21). */
    hasMore: v.optional(v.boolean()),
    ts: v.number(),
  },
  handler: async (ctx, args) => {
    return await withReceipt(ctx, args.requestId, async () => {
      const now = Date.now();
      const run = await ctx.db
        .query("automationRuns")
        .withIndex("byRunId", (q) => q.eq("runId", args.runId))
        .unique();
      const counts = {
        due: args.due,
        sent: args.sent,
        failed: args.failed,
        uncertain: args.uncertain,
        hasMore: args.hasMore ?? false,
        finishedAt: now,
      };
      if (run) {
        await ctx.db.patch(run._id, counts);
      } else {
        await ctx.db.insert("automationRuns", {
          runId: args.runId,
          date: appToday(),
          startedAt: now,
          ...counts,
        });
      }
      return httpResult(200, { ok: true });
    });
  },
});

/** Marks claims whose lease ran out without an ack. Pages and reschedules itself (ADR-21). */
export const watchdog = internalMutation({
  args: { cursor: v.optional(v.string()), now: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const page = await ctx.db
      .query("reminders")
      .withIndex("byStatusLease", (q) =>
        q.eq("status", "claimed").lt("leaseUntil", now),
      )
      .paginate({ numItems: DUE_PAGE_SIZE, cursor: args.cursor ?? null });
    for (const row of page.page) {
      await ctx.db.patch(row._id, {
        status: "uncertain",
        detail: "lease expired without ack",
        updatedAt: now,
      });
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.reminders.watchdog, { cursor: page.continueCursor, now });
    }
    return { uncertain: page.page.length, done: page.isDone };
  },
});
