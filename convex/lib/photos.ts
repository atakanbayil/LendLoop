// Tool photos in Convex file storage. One rule set for user uploads and the seed:
// JPEG, PNG or WebP, at most 5 MB, never another tool's file, and a file that
// stops being a tool's photo is deleted.
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

export type Credit = { author: string; license: string; source: string };
export type PhotoResult = { ok: true } | { ok: false; code: "INVALID_INPUT"; reason: string };

/** What list queries return for a tool's photo. */
export async function photoOf(ctx: QueryCtx, tool: Doc<"tools">) {
  if (!tool.imageId) return null;
  const url = await ctx.storage.getUrl(tool.imageId);
  return url ? { url, credit: tool.imageCredit ?? null } : null;
}

async function holderOf(ctx: QueryCtx, storageId: Id<"_storage">) {
  return await ctx.db
    .query("tools")
    .withIndex("byImage", (q) => q.eq("imageId", storageId))
    .first();
}

/**
 * Attaches an uploaded file to a tool, replacing (and deleting) the old photo.
 * Returns a verdict instead of throwing so a refused file's deletion commits.
 * The caller has already checked who may change this tool.
 */
export async function attachPhoto(
  ctx: MutationCtx,
  tool: Doc<"tools">,
  storageId: Id<"_storage">,
  credit?: Credit,
): Promise<PhotoResult> {
  const holder = await holderOf(ctx, storageId);
  if (holder && holder._id !== tool._id) {
    // Someone else's photo: refuse and never delete it.
    return { ok: false, code: "INVALID_INPUT", reason: "That file belongs to another listing." };
  }
  const meta = await ctx.db.system.get("_storage", storageId);
  if (!meta) return { ok: false, code: "INVALID_INPUT", reason: "The upload was not found. Try again." };
  const type = meta.contentType ?? "";
  const reason = !(PHOTO_TYPES as readonly string[]).includes(type)
    ? "Use a JPEG, PNG or WebP photo."
    : meta.size > MAX_PHOTO_BYTES
      ? "The photo must be 5 MB or smaller."
      : null;
  if (reason) {
    if (!holder) await ctx.storage.delete(storageId);
    return { ok: false, code: "INVALID_INPUT", reason };
  }
  const previous = tool.imageId;
  await ctx.db.patch(tool._id, { imageId: storageId, imageCredit: credit });
  if (previous && previous !== storageId) await ctx.storage.delete(previous);
  return { ok: true };
}

/** Removes a tool's photo and deletes the file. */
export async function dropPhoto(ctx: MutationCtx, tool: Doc<"tools">) {
  if (!tool.imageId) return;
  await ctx.db.patch(tool._id, { imageId: undefined, imageCredit: undefined });
  await ctx.storage.delete(tool.imageId);
}

export const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;
export const ORPHAN_PAGE_SIZE = 1000;

/**
 * One page of the orphan sweep: deletes files no tool points at that were
 * created before the cutoff. _storage is read in creation order, so the sweep
 * is done once it reaches the cutoff or the end of the table; otherwise the
 * caller schedules the next page with the returned cursor.
 */
export async function purgeOrphanPage(ctx: MutationCtx, cutoff: number, cursor: string | null) {
  const page = await ctx.db.system.query("_storage").paginate({ numItems: ORPHAN_PAGE_SIZE, cursor });
  let deleted = 0;
  let reachedCutoff = false;
  for (const file of page.page) {
    if (file._creationTime >= cutoff) {
      reachedCutoff = true;
      break;
    }
    if (!(await holderOf(ctx, file._id))) {
      await ctx.storage.delete(file._id);
      deleted += 1;
    }
  }
  const next = reachedCutoff || page.isDone ? null : page.continueCursor;
  return { scanned: page.page.length, deleted, next };
}
