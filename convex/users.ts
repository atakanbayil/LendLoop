import { v } from "convex/values";
import type { MutationCtx } from "./_generated/server";
import { internalMutation, internalQuery } from "./_generated/server";
import { recordAudit } from "./lib/audit";
import { fail, publicQuery, requireUser, signedInMutation } from "./lib/functions";
import { role } from "./lib/validators";

type ClerkEmail = { id?: string; email_address?: string };
type ClerkUser = {
  id?: string;
  first_name?: string | null;
  last_name?: string | null;
  username?: string | null;
  primary_email_address_id?: string | null;
  email_addresses?: ClerkEmail[];
  /** Milliseconds; when Clerk last changed the user. */
  updated_at?: number;
};

/**
 * The order of two events about one user. Clerk's own updated_at when the
 * payload has it (user.created, user.updated); otherwise the delivery time
 * (user.deleted carries no updated_at, and the tombstone wins anyway). Svix
 * signs every retry with the retry's time, so the delivery time alone would
 * let a late retry of an older update win (ADR-03).
 */
export function eventVersion(data: ClerkUser, deliveredAt: number): number {
  return typeof data.updated_at === "number" && Number.isFinite(data.updated_at) ? data.updated_at : deliveredAt;
}

function displayName(data: ClerkUser): string {
  const joined = [data.first_name?.trim(), data.last_name?.trim()]
    .filter((part): part is string => Boolean(part))
    .join(" ");
  if (joined) return joined.slice(0, 80);
  const username = data.username?.trim();
  if (username) return username.slice(0, 80);
  return "Member";
}

function primaryEmail(data: ClerkUser): string | undefined {
  const match = (data.email_addresses ?? []).find(
    (email) => email.id === data.primary_email_address_id,
  );
  const value = match?.email_address?.trim();
  return value || undefined;
}

async function userByExternalId(ctx: MutationCtx, externalId: string) {
  return await ctx.db
    .query("users")
    .withIndex("byExternalId", (q) => q.eq("externalId", externalId))
    .unique();
}

/** The caller's user row, for userAction (functions.ts). Same checks as requireUser. */
export const current = internalQuery({
  args: {},
  handler: async (ctx) => await requireUser(ctx),
});

export const me = publicQuery({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    const user = await ctx.db
      .query("users")
      .withIndex("byExternalId", (q) => q.eq("externalId", identity.subject))
      .unique();
    if (!user || user.deletedAt !== undefined) return null;
    return {
      name: user.name,
      role: user.role,
      trustedLender: user.trustedLender,
    };
  },
});

/**
 * Creates the caller's user row from the Clerk session token when no webhook
 * has (ADR-26). A local Convex never receives Clerk's webhook, so this is how
 * a new sign-up exists there. The token is signed by Clerk; its email and name
 * claims are added under Clerk → Sessions → Customize session token. The row
 * starts at clerkVersion 0, so any later webhook update or deletion wins
 * (ADR-03), and an existing row, live or deleted, is never touched here.
 */
export const ensure = signedInMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const existing = await userByExternalId(ctx, ctx.identity.subject);
    if (existing?.deletedAt !== undefined) fail("NOT_PROVISIONED", "This account was deleted.");
    if (existing) return null;
    const email = typeof ctx.identity.email === "string" ? ctx.identity.email.trim() : "";
    if (!email.includes("@")) {
      fail(
        "NOT_PROVISIONED",
        "Your sign-in token carries no email address.",
        "In Clerk, add the email and name claims to the session token (README, Quick start), then sign in again.",
      );
    }
    const taken = await ctx.db
      .query("users")
      .withIndex("byEmail", (q) => q.eq("email", email))
      .first();
    if (taken) fail("CONFLICT", "Another account already uses this email address.");
    const name = typeof ctx.identity.name === "string" ? ctx.identity.name.trim().slice(0, 80) : "";
    await ctx.db.insert("users", {
      externalId: ctx.identity.subject,
      name: name || "Member",
      email,
      role: "user",
      trustedLender: false,
      clerkVersion: 0,
    });
    return null;
  },
});

export const applyClerkEvent = internalMutation({
  args: {
    svixId: v.string(),
    version: v.number(),
    type: v.string(),
    data: v.any(),
  },
  handler: async (ctx, args) => {
    const seen = await ctx.db
      .query("webhookReceipts")
      .withIndex("bySvixId", (q) => q.eq("svixId", args.svixId))
      .unique();
    if (seen) return { applied: false, reason: "duplicate" };
    await ctx.db.insert("webhookReceipts", {
      svixId: args.svixId,
      receivedAt: Date.now(),
    });

    if (
      args.type !== "user.created" &&
      args.type !== "user.updated" &&
      args.type !== "user.deleted"
    ) {
      return { applied: false, reason: "ignored" };
    }

    const data = args.data as ClerkUser;
    const externalId = data.id;
    if (!externalId) fail("INVALID_INPUT", "Clerk event has no user id");

    const version = eventVersion(data, args.version);
    const existing = await userByExternalId(ctx, externalId);
    if (
      existing?.deletedAt !== undefined &&
      (args.type === "user.created" || args.type === "user.updated")
    ) {
      return { applied: false, reason: "tombstone" };
    }
    if (existing && existing.clerkVersion >= version) {
      return { applied: false, reason: "stale" };
    }

    if (args.type === "user.deleted") {
      if (existing) {
        await ctx.db.patch(existing._id, {
          deletedAt: Date.now(),
          email: undefined,
          clerkVersion: version,
        });
      } else {
        await ctx.db.insert("users", {
          externalId,
          name: "Deleted user",
          role: "user",
          trustedLender: false,
          deletedAt: Date.now(),
          clerkVersion: version,
        });
      }
      return { applied: true, reason: "deleted" };
    }

    const next = {
      name: displayName(data),
      email: primaryEmail(data),
      clerkVersion: version,
    };
    if (existing) {
      await ctx.db.patch(existing._id, next);
    } else {
      await ctx.db.insert("users", {
        externalId,
        ...next,
        role: "user",
        trustedLender: false,
      });
    }
    return { applied: true, reason: "upsert" };
  },
});

export const setRole = internalMutation({
  args: { email: v.string(), role },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("byEmail", (q) => q.eq("email", args.email))
      .unique();
    if (!user || user.deletedAt !== undefined) fail("NOT_FOUND");
    if (user.role === args.role) return;
    await ctx.db.patch(user._id, { role: args.role });
    // Internal: only the deployment key reaches it (`npx convex run`), so there is no user to name (ADR-27).
    await recordAudit(ctx, {
      action: "role.changed",
      actor: "deployment",
      targetUserId: user._id,
      from: user.role,
      to: args.role,
    });
  },
});
