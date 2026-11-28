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
 * Availability of one tool on `today`, derived from its approved loans.
 * Reads one bounded index range per tool; nothing is stored (D-05).
 */
export async function availabilityOf(
  ctx: { db: QueryCtx["db"] },
  tool: Doc<"tools">,
  today: string,
  owner?: Doc<"users"> | null,
): Promise<Availability> {
  const ownerRow = owner === undefined ? await ctx.db.get(tool.ownerId) : owner;
  const ownerDeleted = !ownerRow || ownerRow.deletedAt !== undefined;
  const approved = await approvedLoans(ctx, tool._id);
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

async function approvedLoans(ctx: { db: QueryCtx["db"] }, toolId: Id<"tools">) {
  return await ctx.db
    .query("loans")
    .withIndex("byToolStatus", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .take(10);
}
