import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { enqueueEvent } from "./outbox";
import { openLoanOf, openLoansOf } from "./lib/availability";
import { appToday, overlaps } from "./lib/dates";
import { fail, refuse, userMutation, userQuery } from "./lib/functions";
import { requireToday } from "./lib/today";
import {
  canApprove,
  canCancel,
  canRequest,
  canDecline,
  canMarkReturned,
  phaseOf,
  type Actor,
} from "./lib/policy";
import { loanStatus } from "./lib/validators";
import { capped } from "./lib/paging";

type EventType = Doc<"outbox">["type"];

function actorOf(user: Doc<"users">): Actor {
  return { id: user._id, role: user.role };
}

async function readLoan(ctx: MutationCtx, loanId: Id<"loans">) {
  const loan = await ctx.db.get(loanId);
  if (!loan) fail("NOT_FOUND");
  return loan;
}

async function patchStatus(
  ctx: MutationCtx,
  loan: Doc<"loans">,
  status: Doc<"loans">["status"],
  extra: {
    decidedBy?: Id<"users">;
    decidedAt?: number;
    returnedAt?: number;
  },
  event: EventType,
  recipientId: Id<"users">,
) {
  await ctx.db.patch(loan._id, { status, ...extra });
  const updated = await ctx.db.get(loan._id);
  if (!updated) fail("NOT_FOUND");
  await enqueueEvent(ctx, { type: event, loan: updated, recipientId });
}

/** Rows one batch job handles per transaction before it schedules the next page (ADR-21). */
export const JOB_PAGE_SIZE = 100;

/**
 * INV-06: a removed tool's pending requests are all declined, with a
 * notification each. The caller has already made the tool inactive in its own
 * transaction, so none of them can be approved from that moment (canApprove
 * refuses an inactive tool); this job only works through the queue.
 */
export async function declineOpenRequests(
  ctx: MutationCtx,
  toolId: Id<"tools">,
  decidedBy: Id<"users">,
) {
  await ctx.scheduler.runAfter(0, internal.loans.declineRequestsOfRemovedTool, { toolId, decidedBy });
}

export const declineRequestsOfRemovedTool = internalMutation({
  args: { toolId: v.id("tools"), decidedBy: v.id("users"), cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("loans")
      .withIndex("byToolStatus", (q) => q.eq("toolId", args.toolId).eq("status", "requested"))
      .paginate({ numItems: JOB_PAGE_SIZE, cursor: args.cursor ?? null });
    const now = Date.now();
    for (const loan of page.page) {
      await patchStatus(ctx, loan, "declined", { decidedBy: args.decidedBy, decidedAt: now }, "request.declined", loan.borrowerId);
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.loans.declineRequestsOfRemovedTool, { ...args, cursor: page.continueCursor });
    }
    return { declined: page.page.length, done: page.isDone };
  },
});

/**
 * INV-06: a removed tool keeps no future reservation. Loans that already
 * started stay open, because the tool is physically with the borrower.
 * A tool has at most one approved loan (INV-01), so this is one row.
 */
export async function cancelReservations(
  ctx: MutationCtx,
  toolId: Id<"tools">,
  decidedBy: Id<"users">,
) {
  const open = await openLoanOf(ctx, toolId);
  if (!open || phaseOf(open, appToday()) !== "reserved") return;
  await patchStatus(ctx, open, "cancelled", { decidedBy, decidedAt: Date.now() }, "request.cancelled", open.borrowerId);
}

/**
 * Whether this borrower already has a pending request on this tool that
 * overlaps the dates. Their pending requests never overlap each other (this
 * check keeps it so), so the one starting last on or before `endDate` is the
 * only candidate: one indexed row, no scan (ADR-21).
 * "Pending" is phaseOf's rule (INV-09): a stored `requested` row whose start
 * passed is already expired, even before the hourly job writes it. If that
 * candidate is expired, every earlier one started even earlier and is expired
 * too, and no pending row can start after it, so the one-row read stays exact.
 */
async function hasOverlappingRequest(
  ctx: { db: QueryCtx["db"] },
  args: { toolId: Id<"tools">; borrowerId: Id<"users">; startDate: string; endDate: string; today: string },
) {
  const latest = await ctx.db
    .query("loans")
    .withIndex("byToolBorrowerStatusStart", (q) =>
      q.eq("toolId", args.toolId).eq("borrowerId", args.borrowerId).eq("status", "requested").lte("startDate", args.endDate),
    )
    .order("desc")
    .first();
  return latest !== null && phaseOf(latest, args.today) === "pending" && overlaps(latest, args);
}

export const request = userMutation({
  args: {
    toolId: v.id("tools"),
    startDate: v.string(),
    endDate: v.string(),
  },
  handler: async (ctx, args) => {
    const tool = await ctx.db.get(args.toolId);
    if (!tool) fail("NOT_FOUND");
    const today = appToday();
    const owner = await ctx.db.get(tool.ownerId);
    // One guard: listing state, deleted owner (ADR-03), own tool (INV-08), dates
    // (INV-12) and a duplicate overlapping request from the same borrower.
    refuse(
      canRequest({
        actor: actorOf(ctx.user),
        tool: {
          ownerId: tool.ownerId,
          active: tool.active,
          ownerDeleted: !owner || owner.deletedAt !== undefined,
        },
        startDate: args.startDate,
        endDate: args.endDate,
        today,
        duplicateOpenRequest: await hasOverlappingRequest(ctx, {
          toolId: tool._id,
          borrowerId: ctx.user._id,
          startDate: args.startDate,
          endDate: args.endDate,
          today,
        }),
      }),
    );
    const loanId = await ctx.db.insert("loans", {
      toolId: tool._id,
      toolName: tool.name,
      ownerId: tool.ownerId,
      borrowerId: ctx.user._id,
      startDate: args.startDate,
      endDate: args.endDate,
      status: "requested",
      createdAt: Date.now(),
    });
    const loan = await ctx.db.get(loanId);
    if (!loan) fail("NOT_FOUND");
    await enqueueEvent(ctx, {
      type: "request.created",
      loan,
      recipientId: tool.ownerId,
    });
    return loanId;
  },
});

export const approve = userMutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, args) => {
    const loan = await readLoan(ctx, args.loanId);
    const tool = await ctx.db.get(loan.toolId);
    const borrower = await ctx.db.get(loan.borrowerId);
    const approved = await openLoansOf(ctx, loan.toolId);
    // One guard for owner, state, date (INV-12, no reliance on the expiry cron)
    // and INV-01 (any approved loan on the tool blocks a new approval).
    refuse(
      canApprove({
        actor: actorOf(ctx.user),
        loan,
        toolActive: Boolean(tool?.active),
        borrowerDeleted: !borrower || borrower.deletedAt !== undefined,
        otherApproved: approved.filter((other) => other._id !== loan._id),
        today: appToday(),
      }),
    );
    await patchStatus(
      ctx,
      loan,
      "approved",
      { decidedBy: ctx.user._id, decidedAt: Date.now() },
      "request.approved",
      loan.borrowerId,
    );
  },
});

export const decline = userMutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, args) => {
    const loan = await readLoan(ctx, args.loanId);
    refuse(canDecline({ actor: actorOf(ctx.user), loan, today: appToday() }));
    await patchStatus(
      ctx,
      loan,
      "declined",
      { decidedBy: ctx.user._id, decidedAt: Date.now() },
      "request.declined",
      loan.borrowerId,
    );
  },
});

export const cancel = userMutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, args) => {
    const loan = await readLoan(ctx, args.loanId);
    refuse(canCancel({ actor: actorOf(ctx.user), loan, today: appToday() }));
    // Safe only after canCancel: the caller is the borrower or the owner, and an
    // owner can't withdraw a pending request. Tested in invariants.test.ts.
    const recipientId =
      ctx.user._id === loan.borrowerId ? loan.ownerId : loan.borrowerId;
    await patchStatus(
      ctx,
      loan,
      "cancelled",
      { decidedBy: ctx.user._id, decidedAt: Date.now() },
      "request.cancelled",
      recipientId,
    );
  },
});

export const markReturned = userMutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, args) => {
    const loan = await readLoan(ctx, args.loanId);
    // ADR-15: the owner declares the return, once the loan has started.
    refuse(canMarkReturned({ actor: actorOf(ctx.user), loan, today: appToday() }));
    await patchStatus(
      ctx,
      loan,
      "returned",
      { returnedAt: Date.now(), decidedBy: ctx.user._id },
      "loan.returned",
      loan.borrowerId,
    );
  },
});

async function loanPage(
  ctx: { db: QueryCtx["db"]; user: Doc<"users"> },
  who: "borrower" | "owner",
  status: Doc<"loans">["status"] | undefined,
  paginationOpts: { numItems: number; cursor: string | null },
  today: string,
) {
  if (who === "borrower") {
    const query = status
      ? ctx.db
          .query("loans")
          .withIndex("byBorrowerStatus", (q) =>
            q.eq("borrowerId", ctx.user._id).eq("status", status),
          )
      : ctx.db
          .query("loans")
          .withIndex("byBorrower", (q) => q.eq("borrowerId", ctx.user._id));
    return decorate(ctx, await query.order("desc").paginate(capped(paginationOpts)), today);
  }
  const query = status
    ? ctx.db
        .query("loans")
        .withIndex("byOwnerStatus", (q) =>
          q.eq("ownerId", ctx.user._id).eq("status", status),
        )
    : ctx.db
        .query("loans")
        .withIndex("byOwner", (q) => q.eq("ownerId", ctx.user._id));
  return decorate(ctx, await query.order("desc").paginate(capped(paginationOpts)), today);
}

/**
 * Attach the derived phase and the action verdicts for the viewer, so the UI
 * labels rows and enables buttons from the same policy the mutations run (INV-07).
 */
async function decorate<T extends { page: Doc<"loans">[] }>(
  ctx: { db: QueryCtx["db"]; user: Doc<"users"> },
  result: T,
  today: string,
) {
  const actor = actorOf(ctx.user);
  const tools = new Map<string, Doc<"tools"> | null>();
  const approvedByTool = new Map<string, Doc<"loans">[]>();
  const page = [];
  for (const loan of result.page) {
    if (!tools.has(loan.toolId)) {
      tools.set(loan.toolId, await ctx.db.get(loan.toolId));
      approvedByTool.set(loan.toolId, await openLoansOf(ctx, loan.toolId));
    }
    const tool = tools.get(loan.toolId);
    const borrower = await ctx.db.get(loan.borrowerId);
    page.push({
      ...loan,
      phase: phaseOf(loan, today),
      actions: {
        approve: canApprove({
          actor,
          loan,
          toolActive: Boolean(tool?.active),
          borrowerDeleted: !borrower || borrower.deletedAt !== undefined,
          otherApproved: (approvedByTool.get(loan.toolId) ?? []).filter((other) => other._id !== loan._id),
          today,
        }),
        decline: canDecline({ actor, loan, today }),
        cancel: canCancel({ actor, loan, today }),
        markReturned: canMarkReturned({ actor, loan, today }),
      },
    });
  }
  // Omit first: a spread of the generic T would keep `page` typed as plain rows.
  const decorated: Omit<T, "page"> & { page: typeof page } = { ...result, page };
  return decorated;
}

export const mine = userQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(loanStatus),
    today: v.string(),
  },
  handler: async (ctx, args) => {
    return await loanPage(ctx, "borrower", args.status, args.paginationOpts, requireToday(args.today));
  },
});

export const incoming = userQuery({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(loanStatus),
    today: v.string(),
  },
  handler: async (ctx, args) => {
    return await loanPage(ctx, "owner", args.status, args.paginationOpts, requireToday(args.today));
  },
});

export const activity = userQuery({
  args: { loanId: v.id("loans") },
  handler: async (ctx, args) => {
    const loan = await ctx.db.get(args.loanId);
    if (!loan) fail("NOT_FOUND");
    const allowed =
      loan.borrowerId === ctx.user._id ||
      loan.ownerId === ctx.user._id ||
      ctx.user.role === "admin";
    if (!allowed) fail("FORBIDDEN");
    const events = await ctx.db
      .query("outbox")
      .withIndex("byLoan", (q) => q.eq("loanId", loan._id))
      .order("desc")
      .take(10);
    const reminders = await ctx.db
      .query("reminders")
      .withIndex("byLoan", (q) => q.eq("loanId", loan._id))
      .order("desc")
      .take(10);
    const merged = [
      ...events.map((event) => ({
        kind: "notification" as const,
        status: event.status,
        type: event.type,
        at: event.updatedAt,
        detail: event.lastError,
      })),
      ...reminders.map((reminder) => ({
        kind: "reminder" as const,
        status: reminder.status,
        type: undefined,
        at: reminder.updatedAt,
        detail: reminder.detail,
      })),
    ];
    merged.sort((a, b) => b.at - a.at);
    return merged.slice(0, 10);
  },
});

/**
 * Stores `expired` on requests whose start day has passed. Hourly cron; pages
 * through the queue and schedules the next page with a cursor and the same
 * `today`, like the orphan sweep (ADR-21). The phase is derived before this
 * runs anyway (phaseOf), so the job is bookkeeping and notification only.
 */
export const expireRequests = internalMutation({
  args: { cursor: v.optional(v.string()), today: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const today = args.today ?? appToday();
    const page = await ctx.db
      .query("loans")
      .withIndex("byStatusStart", (q) =>
        // Index bound: ISO days sort as strings (lib/dates.ts), so lt is isBefore.
        q.eq("status", "requested").lt("startDate", today),
      )
      .paginate({ numItems: JOB_PAGE_SIZE, cursor: args.cursor ?? null });
    const now = Date.now();
    for (const loan of page.page) {
      await patchStatus(ctx, loan, "expired", { decidedAt: now }, "request.expired", loan.borrowerId);
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.loans.expireRequests, { cursor: page.continueCursor, today });
    }
    return { expired: page.page.length, done: page.isDone };
  },
});
