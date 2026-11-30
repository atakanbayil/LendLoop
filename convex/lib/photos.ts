// Tool photos in Convex file storage. One rule set for user uploads and the seed:
// JPEG, PNG or WebP as proven by the file's first bytes, at most 5 MB, never
// another tool's file, and a file that stops being a tool's photo is deleted.
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { fail } from "./functions";

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

export type Credit = { author: string; license: string; source: string };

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
 * The image type a file's first bytes prove, or null. The type the browser
 * declared on upload is never trusted (OWASP File Upload Cheat Sheet).
 * JPEG: FF D8 FF. PNG: 89 50 4E 47 0D 0A 1A 0A. WebP: "RIFF" ???? "WEBP".
 */
export function sniffImageType(head: Uint8Array): (typeof PHOTO_TYPES)[number] | null {
  const starts = (offset: number, bytes: number[]) => bytes.every((byte, i) => head[offset + i] === byte);
  if (starts(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts(0, [0x52, 0x49, 0x46, 0x46]) && starts(8, [0x57, 0x45, 0x42, 0x50])) return "image/webp";
  return null;
}

/** Bytes sniffImageType needs. */
export const SNIFF_BYTES = 12;

export type UploadMeta = { size: number; declaredType: string } | null;

/** The file's size and the Content-Type it was uploaded with, or null when it does not exist. */
export async function uploadMeta(ctx: QueryCtx, storageId: Id<"_storage">): Promise<UploadMeta> {
  const meta = await ctx.db.system.get("_storage", storageId);
  return meta ? { size: meta.size, declaredType: meta.contentType ?? "" } : null;
}

/**
 * Why an upload can't be a photo, or null. Convex serves a stored file with the
 * type it was uploaded with, so that type must be an image type AND the one the
 * bytes prove (ADR-23): a PNG declared as text/html would be served as HTML.
 */
export function photoRefusal(meta: UploadMeta, head: Uint8Array | null): string | null {
  if (!meta) return "The upload was not found. Try again.";
  if (meta.size > MAX_PHOTO_BYTES) return "The photo must be 5 MB or smaller.";
  if (!head) return "The upload was not found. Try again.";
  const actual = sniffImageType(head);
  if (!actual || !(PHOTO_TYPES as readonly string[]).includes(meta.declaredType)) return "Use a JPEG, PNG or WebP photo.";
  if (actual !== meta.declaredType) return "The file's type does not match its contents. Upload the photo again.";
  return null;
}

/** Deletes a refused upload, unless a listing holds it: another tool's file is never deleted. */
export async function discardUpload(ctx: MutationCtx, storageId: Id<"_storage">) {
  if (await holderOf(ctx, storageId)) return;
  if (await ctx.db.system.get("_storage", storageId)) await ctx.storage.delete(storageId);
}

/**
 * Attaches a checked upload to a tool, replacing (and deleting) the old photo.
 * Runs in the mutation after the action read the bytes; refusals throw and
 * delete nothing. The caller has already re-checked who may change this tool.
 */
export async function attachPhoto(
  ctx: MutationCtx,
  tool: Doc<"tools">,
  storageId: Id<"_storage">,
  credit?: Credit,
): Promise<void> {
  const holder = await holderOf(ctx, storageId);
  if (holder && holder._id !== tool._id) {
    // Someone else's photo: refuse and never delete it.
    fail("INVALID_INPUT", "That file belongs to another listing.");
  }
  const meta = await uploadMeta(ctx, storageId);
  if (meta === null) fail("INVALID_INPUT", "The upload was not found. Try again.");
  if (meta.size > MAX_PHOTO_BYTES) fail("INVALID_INPUT", "The photo must be 5 MB or smaller.");
  const previous = tool.imageId;
  await ctx.db.patch(tool._id, { imageId: storageId, imageCredit: credit });
  if (previous && previous !== storageId) await ctx.storage.delete(previous);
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
