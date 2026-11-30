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

export function fail(code: ErrorCode, message?: string): never {
  throw new ConvexError(message ? { code, message } : { code });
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
    if (!canAdminister(user).ok) fail("FORBIDDEN");
    return { user };
  }),
);

export const adminMutation = customMutation(
  mutation,
  customCtx(async (ctx) => {
    const user = await requireUser(ctx);
    if (!canAdminister(user).ok) fail("FORBIDDEN");
    return { user };
  }),
);
