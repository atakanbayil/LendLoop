import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { declineOpenRequests } from "./loans";
import { availabilityOf, openLoansOf } from "./lib/availability";
import {
  attachPhoto,
  discardUpload as discardUploadFile,
  dropPhoto,
  MAX_PHOTO_BYTES,
  ORPHAN_AGE_MS,
  photoOf,
  purgeOrphanPage,
  SNIFF_BYTES,
  sniffImageType,
  uploadSize,
} from "./lib/photos";
import { appToday } from "./lib/dates";
import { canDeleteTool, canEditTool, canRemoveTool, canRequestTool, type Actor } from "./lib/policy";
import { requireToday } from "./lib/today";
import { fail, requireUser, userAction, userMutation, userQuery } from "./lib/functions";
import { category, condition, imageCredit } from "./lib/validators";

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

async function ownedTool(ctx: MutationCtx & { user: Doc<"users"> }, toolId: Id<"tools">) {
  const tool = await ctx.db.get(toolId);
  if (!tool) fail("NOT_FOUND");
  if (tool.ownerId !== ctx.user._id) fail("FORBIDDEN");
  return tool;
}

/**
 * Active tools, one page at a time (ADR-21). The index selects active tools and
 * the category; a deleted owner's tool is dropped inside the page, so a page can
 * hold fewer rows than asked for. The client keeps loading until isDone.
 */
export function activeTools(ctx: { db: QueryCtx["db"] }, toolCategory: Doc<"tools">["category"] | undefined) {
  return toolCategory
    ? ctx.db.query("tools").withIndex("byActiveCategory", (q) => q.eq("active", true).eq("category", toolCategory))
    : ctx.db.query("tools").withIndex("byActiveCategory", (q) => q.eq("active", true));
}

export const list = userQuery({
  args: { category: v.optional(category), today: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const today = requireToday(args.today);
    const result = await activeTools(ctx, args.category).paginate(args.paginationOpts);
    const owners = new Map<string, Doc<"users"> | null>();
    const rows = [];
    for (const tool of result.page) {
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
        image: await photoOf(ctx, tool),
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
    return { ...result, page: rows };
  },
});

export const mine = userQuery({
  args: { today: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const today = requireToday(args.today);
    const result = await ctx.db
      .query("tools")
      .withIndex("byOwner", (q) => q.eq("ownerId", ctx.user._id))
      .paginate(args.paginationOpts);
    const rows = [];
    for (const tool of result.page) {
      const approved = tool.active ? await openLoansOf(ctx, tool._id) : [];
      rows.push({
        ...tool,
        image: await photoOf(ctx, tool),
        actions: {
          edit: canEditTool({ actor: actorOf(ctx.user), tool }),
          remove: canDeleteTool({ actor: actorOf(ctx.user), tool, approvedLoans: approved, today }),
        },
      });
    }
    return { ...result, page: rows };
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
    const approved = await openLoansOf(ctx, tool._id);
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
    await dropPhoto(ctx, tool);
    await declineOpenRequests(ctx, tool._id, ctx.user._id);
  },
});

// ---- Photos (Convex file storage) ------------------------------------------
// Who may change a photo is the same question as who may edit the listing
// (canEditTool): the owner, while the listing is active. Nobody else, admins
// included. File rules and lifecycle live in lib/photos.ts.

function photoVerdict(user: Doc<"users">, tool: Doc<"tools"> | null) {
  if (!tool) fail("NOT_FOUND");
  const verdict = canEditTool({ actor: actorOf(user), tool });
  if (!verdict.ok) fail(verdict.code, verdict.reason);
  return tool;
}

async function photoTool(ctx: MutationCtx & { user: Doc<"users"> }, toolId: Id<"tools">) {
  return photoVerdict(ctx.user, await ctx.db.get(toolId));
}

/** Step 1 of an upload: a short-lived URL the browser POSTs the file to. */
export const generateUploadUrl = userMutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, args) => {
    await photoTool(ctx, args.toolId);
    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Step 2: attach the uploaded file. An action, because only an action can read
 * the file's bytes:
 *   1. who may change this listing (fast refusal, nothing deleted);
 *   2. size from the storage metadata, without reading the file;
 *   3. the first bytes must prove JPEG, PNG or WebP;
 *   4. an internal mutation re-checks who may change the listing (the action
 *      is not a transaction, so step 1 may be stale) and attaches the file.
 * A refused file is deleted before the error is thrown; the deletion commits
 * because it ran in its own mutation. A file another listing holds is never
 * deleted (discardUpload).
 */
export const setToolImage = userAction({
  args: { toolId: v.id("tools"), storageId: v.id("_storage") },
  handler: async (ctx, args): Promise<null> => {
    const size = await ctx.runQuery(internal.tools.photoUpload, { toolId: args.toolId, storageId: args.storageId });
    await checkUploadBytes(ctx, args.storageId, size);
    await ctx.runMutation(internal.tools.attachChecked, { toolId: args.toolId, storageId: args.storageId });
    return null;
  },
});

async function checkUploadBytes(ctx: ActionCtx, storageId: Id<"_storage">, size: number | null) {
  const refuse = async (reason: string): Promise<never> => {
    await ctx.runMutation(internal.tools.discardUpload, { storageId });
    fail("INVALID_INPUT", reason);
  };
  if (size === null) await refuse("The upload was not found. Try again.");
  if (size !== null && size > MAX_PHOTO_BYTES) await refuse("The photo must be 5 MB or smaller.");
  const blob = await ctx.storage.get(storageId);
  if (!blob) await refuse("The upload was not found. Try again.");
  const head = new Uint8Array(await blob!.slice(0, SNIFF_BYTES).arrayBuffer());
  if (!sniffImageType(head)) await refuse("Use a JPEG, PNG or WebP photo.");
}

/** Step 1 of setToolImage: may this user change the listing? Returns the upload's size. */
export const photoUpload = internalQuery({
  args: { toolId: v.id("tools"), storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    photoVerdict(user, await ctx.db.get(args.toolId));
    return await uploadSize(ctx, args.storageId);
  },
});

/** Step 4 of setToolImage: the same check again, inside the transaction that attaches. */
export const attachChecked = internalMutation({
  args: { toolId: v.id("tools"), storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const tool = photoVerdict(user, await ctx.db.get(args.toolId));
    await attachPhoto(ctx, tool, args.storageId);
  },
});

export const discardUpload = internalMutation({
  args: { storageId: v.id("_storage") },
  handler: async (ctx, args) => discardUploadFile(ctx, args.storageId),
});

export const removeToolImage = userMutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, args) => {
    const tool = await photoTool(ctx, args.toolId);
    await dropPhoto(ctx, tool);
  },
});

/** Seed only: an upload URL without a user (run with the deployment's admin key). */
export const seedUploadUrl = internalMutation({
  args: {},
  handler: async (ctx) => await ctx.storage.generateUploadUrl(),
});

/** Seed only: attach a Wikimedia Commons photo with its credit, under the same byte and size checks. */
export const setImage = internalAction({
  args: { toolId: v.id("tools"), storageId: v.id("_storage"), credit: imageCredit },
  handler: async (ctx, args): Promise<null> => {
    const size = await ctx.runQuery(internal.tools.seedUploadSize, { toolId: args.toolId, storageId: args.storageId });
    await checkUploadBytes(ctx, args.storageId, size);
    await ctx.runMutation(internal.tools.attachSeedPhoto, args);
    return null;
  },
});

export const seedUploadSize = internalQuery({
  args: { toolId: v.id("tools"), storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    if (!(await ctx.db.get(args.toolId))) fail("NOT_FOUND");
    return await uploadSize(ctx, args.storageId);
  },
});

export const attachSeedPhoto = internalMutation({
  args: { toolId: v.id("tools"), storageId: v.id("_storage"), credit: imageCredit },
  handler: async (ctx, args) => {
    const tool = await ctx.db.get(args.toolId);
    if (!tool) fail("NOT_FOUND");
    await attachPhoto(ctx, tool, args.storageId, args.credit);
  },
});

/**
 * Daily: delete uploads no tool points at once they are older than 24 hours.
 * Works through _storage a page at a time; each page schedules the next one with
 * the same cutoff until it reaches the cutoff or the end of the table.
 */
export const purgeOrphanImages = internalMutation({
  args: { cursor: v.optional(v.string()), cutoff: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const cutoff = args.cutoff ?? Date.now() - ORPHAN_AGE_MS;
    const result = await purgeOrphanPage(ctx, cutoff, args.cursor ?? null);
    if (result.next !== null) {
      await ctx.scheduler.runAfter(0, internal.tools.purgeOrphanImages, { cursor: result.next, cutoff });
    }
    return result;
  },
});
