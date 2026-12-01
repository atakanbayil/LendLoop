import { ConvexError } from "convex/values";
import {
  customAction,
  customCtx,
  customMutation,
  customQuery,
} from "convex-helpers/server/customFunctions";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { action, mutation, query, type QueryCtx } from "../_generated/server";
import { canAdminister } from "./policy";

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "NOT_PROVISIONED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "CONFLICT"
  | "INVALID_STATE";

/**
 * The one shape every refusal has (ADR-20), on the wire and in the UI. A `can*`
 * verdict that says no is already this shape, so the server throws it as is.
 */
export type Refusal = { code: ErrorCode; reason: string; nextStep?: string };

/** What a refusal says when the code is all there is to say. */
const DEFAULT_REASON: Record<ErrorCode, string> = {
  UNAUTHENTICATED: "Sign in to continue.",
  NOT_PROVISIONED: "Your account is still being set up. Try again in a moment.",
  FORBIDDEN: "You can't do that.",
  NOT_FOUND: "That could not be found.",
  INVALID_INPUT: "Check the form and try again.",
  CONFLICT: "Something changed in the meantime. Refresh and try again.",
  INVALID_STATE: "This has already changed. Refresh to see where it stands.",
};

export function fail(code: ErrorCode, reason?: string, nextStep?: string): never {
  const refusal: Refusal = { code, reason: reason ?? DEFAULT_REASON[code] };
  if (nextStep !== undefined) refusal.nextStep = nextStep;
  throw new ConvexError(refusal);
}

/** Throws a refused verdict exactly as the button received it; does nothing when it allows. */
export function refuse(verdict: { ok: true } | ({ ok: false } & Refusal)): void {
  if (!verdict.ok) fail(verdict.code, verdict.reason, verdict.nextStep);
}

export async function requireUser(ctx: QueryCtx): Promise<Doc<"users">> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) fail("UNAUTHENTICATED");
  const user = await ctx.db
    .query("users")
    .withIndex("byExternalId", (q) => q.eq("externalId", identity.subject))
    .unique();
  if (!user || user.deletedAt !== undefined) fail("NOT_PROVISIONED");
  return user;
}

export const publicQuery = customQuery(query, customCtx(async () => ({})));

export const userQuery = customQuery(
  query,
  customCtx(async (ctx) => ({ user: await requireUser(ctx) })),
);

export const userMutation = customMutation(
  mutation,
  customCtx(async (ctx) => ({ user: await requireUser(ctx) })),
);

/**
 * A mutation for a caller Clerk has signed in but Convex may not know yet.
 * Only users.ensure uses it (ADR-26).
 */
export const signedInMutation = customMutation(
  mutation,
  customCtx(async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) fail("UNAUTHENTICATED");
    return { identity };
  }),
);

/**
 * An action for a signed-in user. Actions have no database, so the user is
 * resolved by an internal query, which runs with the caller's identity.
 */
export const userAction = customAction(
  action,
  customCtx(async (ctx): Promise<{ user: Doc<"users"> }> => ({ user: await ctx.runQuery(internal.users.current, {}) })),
);

export const adminQuery = customQuery(
  query,
  customCtx(async (ctx) => {
    const user = await requireUser(ctx);
    refuse(canAdminister(user));
    return { user };
  }),
);

export const adminMutation = customMutation(
  mutation,
  customCtx(async (ctx) => {
    const user = await requireUser(ctx);
    refuse(canAdminister(user));
    return { user };
  }),
);
