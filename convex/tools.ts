import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { declineOpenRequests } from "./loans";
import { availabilityOf } from "./lib/availability";
import { appToday } from "./lib/dates";
import { canDeleteTool, canEditTool, canRemoveTool, canRequestTool, type Actor } from "./lib/policy";
import { requireToday } from "./lib/today";
import { fail, userMutation, userQuery } from "./lib/functions";
import { category, condition } from "./lib/validators";

function cleanName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 80) {
    fail("INVALID_INPUT", "Name must be 1 to 80 characters");
  }
  return trimmed;
}

function cleanDescription(description: string): string {
  const trimmed = description.trim();
  if (trimmed.length > 500) {
    fail("INVALID_INPUT", "Description must be 500 characters or fewer");
  }
  return trimmed;
}

function actorOf(user: Doc<"users">): Actor {
  return { id: user._id, role: user.role };
}

async function approvedLoansOf(ctx: { db: QueryCtx["db"] }, toolId: Id<"tools">) {
  return await ctx.db
    .query("loans")
    .withIndex("byToolStatus", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .take(50);
}

async function ownedTool(ctx: MutationCtx & { user: Doc<"users"> }, toolId: Id<"tools">) {
  const tool = await ctx.db.get(toolId);
  if (!tool) fail("NOT_FOUND");
  if (tool.ownerId !== ctx.user._id) fail("FORBIDDEN");
  return tool;
}

export const list = userQuery({
  args: { category: v.optional(category), today: v.string() },
  handler: async (ctx, args) => {
    const today = requireToday(args.today);
    const tools = args.category
      ? await ctx.db
          .query("tools")
          .withIndex("byActiveCategory", (q) =>
            q.eq("active", true).eq("category", args.category!),
          )
          .take(200)
      : await ctx.db
          .query("tools")
          .withIndex("byActiveCategory", (q) => q.eq("active", true))
          .take(200);
    const owners = new Map<string, Doc<"users"> | null>();
    const rows = [];
    for (const tool of tools) {
      if (!owners.has(tool.ownerId)) {
        owners.set(tool.ownerId, await ctx.db.get(tool.ownerId));
      }
      const owner = owners.get(tool.ownerId);
      const availability = await availabilityOf(ctx, tool, today, owner);
      if (availability.phase === "removed") continue;
      rows.push({
        _id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        ownerName: owner?.name ?? "Member",
        trustedLender: owner?.trustedLender ?? false,
        ...availability,
        // INV-07: the UI renders these verdicts; the mutations run the same policy.
        actions: {
          request: canRequestTool({
            actor: actorOf(ctx.user),
            tool: { ownerId: tool.ownerId, active: tool.active },
          }),
          adminRemove: canRemoveTool({ actor: actorOf(ctx.user), tool }),
        },
      });
    }
    return rows;
  },
});

export const mine = userQuery({
  args: { today: v.string() },
  handler: async (ctx, args) => {
    const today = requireToday(args.today);
    const tools = await ctx.db
      .query("tools")
      .withIndex("byOwner", (q) => q.eq("ownerId", ctx.user._id))
      .take(200);
    const rows = [];
    for (const tool of tools) {
      const approved = tool.active ? await approvedLoansOf(ctx, tool._id) : [];
      rows.push({
        ...tool,
        actions: {
          edit: canEditTool({ actor: actorOf(ctx.user), tool }),
          remove: canDeleteTool({ actor: actorOf(ctx.user), tool, approvedLoans: approved, today }),
        },
      });
    }
    return rows;
  },
});

export const create = userMutation({
  args: {
    name: v.string(),
    category,
    condition,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("tools", {
      ownerId: ctx.user._id,
      name: cleanName(args.name),
      category: args.category,
      condition: args.condition,
      description: cleanDescription(args.description),
      active: true,
      createdAt: Date.now(),
    });
  },
});

export const update = userMutation({
  args: {
    toolId: v.id("tools"),
    name: v.string(),
    category,
    condition,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const tool = await ownedTool(ctx, args.toolId);
    const verdict = canEditTool({ actor: actorOf(ctx.user), tool });
    if (!verdict.ok) fail(verdict.code, verdict.reason);
    await ctx.db.patch(tool._id, {
      name: cleanName(args.name),
      category: args.category,
      condition: args.condition,
      description: cleanDescription(args.description),
    });
  },
});

export const remove = userMutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, args) => {
    const tool = await ownedTool(ctx, args.toolId);
    const approved = await approvedLoansOf(ctx, tool._id);
    // D-08: any approved, unreturned loan (reserved, out or overdue) blocks deletion.
    // A second delete of a removed listing is refused, matching the verdict tools.mine shows.
    const verdict = canDeleteTool({
      actor: actorOf(ctx.user),
      tool,
      approvedLoans: approved,
      today: appToday(),
    });
    if (!verdict.ok) fail(verdict.code, verdict.reason);
    await ctx.db.patch(tool._id, { active: false });
    await declineOpenRequests(ctx, tool._id, ctx.user._id);
  },
});
