import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { enqueueEvent } from "./outbox";
import { appToday, overlaps } from "./lib/dates";
import { fail, userMutation, userQuery } from "./lib/functions";
import { requireToday } from "./lib/today";
import {
  canApprove,
  canCancel,
  canRequest,
  canDecline,
  canMarkReturned,
  phaseOf,
  type Actor,
  type Verdict,
} from "./lib/policy";
import { loanStatus } from "./lib/validators";

type EventType = Doc<"outbox">["type"];

function actorOf(user: Doc<"users">): Actor {
  return { id: user._id, role: user.role };
}

/** Turn a refused policy verdict into the same ConvexError shape as fail(). */
function must(verdict: Verdict) {
  if (!verdict.ok) fail(verdict.code, verdict.reason);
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

export async function declineOpenRequests(
  ctx: MutationCtx,
  toolId: Id<"tools">,
  decidedBy: Id<"users">,
) {
  const open = await ctx.db
    .query("loans")
    .withIndex("byToolStatus", (q) =>
      q.eq("toolId", toolId).eq("status", "requested"),
    )
    .take(100);
  const now = Date.now();
  for (const loan of open) {
    await patchStatus(
      ctx,
      loan,
      "declined",
      { decidedBy, decidedAt: now },
      "request.declined",
      loan.borrowerId,
    );
  }
}

/**
 * INV-06: a removed tool keeps no future reservation. Loans that already
 * started stay open, because the tool is physically with the borrower.
 */
export async function cancelReservations(
  ctx: MutationCtx,
  toolId: Id<"tools">,
  decidedBy: Id<"users">,
) {
  const approved = await ctx.db
    .query("loans")
    .withIndex("byToolStatus", (q) =>
      q.eq("toolId", toolId).eq("status", "approved"),
    )
    .take(100);
  const today = appToday();
  const now = Date.now();
  for (const loan of approved) {
    if (phaseOf(loan, today) !== "reserved") continue;
    await patchStatus(
      ctx,
      loan,
      "cancelled",
      { decidedBy, decidedAt: now },
      "request.cancelled",
      loan.borrowerId,
    );
  }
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
    const owner = await ctx.db.get(tool.ownerId);
    const open = await ctx.db
      .query("loans")
      .withIndex("byToolStatus", (q) =>
        q.eq("toolId", tool._id).eq("status", "requested"),
      )
      .take(100);
    // One guard: listing state, deleted owner (R-8), own tool (INV-08), dates
    // (INV-12) and a duplicate overlapping request from the same borrower.
    must(
      canRequest({
        actor: actorOf(ctx.user),
        tool: {
          ownerId: tool.ownerId,
          active: tool.active,
          ownerDeleted: !owner || owner.deletedAt !== undefined,
        },
        startDate: args.startDate,
        endDate: args.endDate,
        today: appToday(),
        duplicateOpenRequest: open.some(
          (loan) =>
            loan.borrowerId === ctx.user._id &&
            overlaps(loan, { startDate: args.startDate, endDate: args.endDate }),
        ),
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
    const approved = await ctx.db
      .query("loans")
      .withIndex("byToolStatus", (q) =>
        q.eq("toolId", loan.toolId).eq("status", "approved"),
      )
      .take(100);
    // One guard for owner, state, date (INV-12, no reliance on the expiry cron)
    // and INV-01 (any approved loan on the tool blocks a new approval).
    must(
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
    must(canDecline({ actor: actorOf(ctx.user), loan, today: appToday() }));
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
    must(canCancel({ actor: actorOf(ctx.user), loan, today: appToday() }));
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
    // D-01: the owner declares the return, once the loan has started.
    must(canMarkReturned({ actor: actorOf(ctx.user), loan, today: appToday() }));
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
    return decorate(ctx, await query.order("desc").paginate(paginationOpts), today);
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
  return decorate(ctx, await query.order("desc").paginate(paginationOpts), today);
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
      approvedByTool.set(
        loan.toolId,
        await ctx.db
          .query("loans")
          .withIndex("byToolStatus", (q) => q.eq("toolId", loan.toolId).eq("status", "approved"))
          .take(100),
      );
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
  return { ...result, page };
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

export const expireRequests = internalMutation({
  args: {},
  handler: async (ctx) => {
    const today = appToday();
    const due = await ctx.db
      .query("loans")
      .withIndex("byStatusStart", (q) =>
        // Index bound: ISO days sort as strings (lib/dates.ts), so lt is isBefore.
        q.eq("status", "requested").lt("startDate", today),
      )
      .take(100);
    const now = Date.now();
    for (const loan of due) {
      await patchStatus(
        ctx,
        loan,
        "expired",
        { decidedAt: now },
        "request.expired",
        loan.borrowerId,
      );
    }
    return { expired: due.length };
  },
});
