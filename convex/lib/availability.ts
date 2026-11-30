import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { phaseOf, toolPhaseOf, type ToolPhase } from "./policy";

export type Availability = {
  phase: ToolPhase;
  available: boolean;
  /** Start of the blocking loan, set when the tool is reserved. */
  from?: string;
  /** End of the blocking loan, set when the tool is reserved, out or overdue. */
  until?: string;
};

/**
 * The tool's approved, unreturned loan, if any. One indexed row: approving is
 * refused while one exists (INV-01, ADR-14), so a tool never has two. Reading
 * the index range also makes two concurrent approvals conflict.
 */
export async function openLoanOf(ctx: { db: QueryCtx["db"] }, toolId: Id<"tools">) {
  return await ctx.db
    .query("loans")
    .withIndex("byToolStatus", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .first();
}

/** The open loan as the list the policy functions take. */
export async function openLoansOf(ctx: { db: QueryCtx["db"] }, toolId: Id<"tools">) {
  const open = await openLoanOf(ctx, toolId);
  return open ? [open] : [];
}

/**
 * Availability of one tool on `today`, derived from its open loan.
 * Nothing is stored (ADR-16).
 */
export async function availabilityOf(
  ctx: { db: QueryCtx["db"] },
  tool: Doc<"tools">,
  today: string,
  owner?: Doc<"users"> | null,
): Promise<Availability> {
  const ownerRow = owner === undefined ? await ctx.db.get(tool.ownerId) : owner;
  const ownerDeleted = !ownerRow || ownerRow.deletedAt !== undefined;
  const approved = await openLoansOf(ctx, tool._id);
  const phase = toolPhaseOf({ active: tool.active, ownerDeleted }, approved, today);
  if (phase === "available" || phase === "removed") {
    return { phase, available: phase === "available" };
  }
  const blocking = approved.find((loan) => phaseOf(loan, today) === phase);
  return {
    phase,
    available: false,
    from: phase === "reserved" ? blocking?.startDate : undefined,
    until: blocking?.endDate,
  };
}
