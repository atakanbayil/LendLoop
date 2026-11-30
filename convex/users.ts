import { v } from "convex/values";
import type { MutationCtx } from "./_generated/server";
import { internalMutation, internalQuery } from "./_generated/server";
import { fail, publicQuery, requireUser } from "./lib/functions";
import { role } from "./lib/validators";

type ClerkEmail = { id?: string; email_address?: string };
type ClerkUser = {
  id?: string;
  first_name?: string | null;
  last_name?: string | null;
  username?: string | null;
  primary_email_address_id?: string | null;
  email_addresses?: ClerkEmail[];
};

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

    const existing = await userByExternalId(ctx, externalId);
    if (
      existing?.deletedAt !== undefined &&
      (args.type === "user.created" || args.type === "user.updated")
    ) {
      return { applied: false, reason: "tombstone" };
    }
    if (existing && existing.clerkVersion >= args.version) {
      return { applied: false, reason: "stale" };
    }

    if (args.type === "user.deleted") {
      if (existing) {
        await ctx.db.patch(existing._id, {
          deletedAt: Date.now(),
          email: undefined,
          clerkVersion: args.version,
        });
      } else {
        await ctx.db.insert("users", {
          externalId,
          name: "Deleted user",
          role: "user",
          trustedLender: false,
          deletedAt: Date.now(),
          clerkVersion: args.version,
        });
      }
      return { applied: true, reason: "deleted" };
    }

    const next = {
      name: displayName(data),
      email: primaryEmail(data),
      clerkVersion: args.version,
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
    await ctx.db.patch(user._id, { role: args.role });
  },
});
