import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/** One privileged change, as the caller describes it; `at` is added here. */
export type AuditEntry = Omit<Doc<"auditLog">, "_id" | "_creationTime" | "at">;

/**
 * Appends one audit row (ADR-27). Call it inside the mutation that makes the
 * change, after the change: both commit together or neither does, and a
 * refused change throws before it gets here.
 */
export async function recordAudit(ctx: MutationCtx, entry: AuditEntry): Promise<void> {
  await ctx.db.insert("auditLog", { ...entry, at: Date.now() });
}
