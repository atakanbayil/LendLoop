// Client side of a tool photo upload. The server is the authority (type, size,
// ownership); this side keeps uploads small and strips metadata.
import type { Id } from "@/convex/_generated/dataModel";
import { clientRefusal } from "@/lib/errors";

export const ACCEPTED_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const MAX_EDGE = 1600;

export type PreparedPhoto = { blob: Blob; previewUrl: string };

/**
 * Re-encodes the picked image through a canvas: longest edge at most 1600 px,
 * WebP (JPEG where the browser can't encode WebP). Drawing to a canvas keeps only
 * pixels, so EXIF data such as GPS position never leaves the device.
 */
export async function preparePhoto(file: File): Promise<PreparedPhoto | { error: string }> {
  if (!(ACCEPTED_PHOTO_TYPES as readonly string[]).includes(file.type)) {
    return { error: "Use a JPEG, PNG or WebP photo." };
  }
  if (file.size > MAX_SOURCE_BYTES) return { error: "That photo is too large to process (over 25 MB)." };
  let bitmap: ImageBitmap;
  try {
    // from-image applies the EXIF orientation before the metadata is dropped.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return { error: "That file could not be read as an image." };
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const encode = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
  let blob = await encode("image/webp");
  if (!blob || blob.type !== "image/webp") blob = await encode("image/jpeg");
  if (!blob) return { error: "That photo could not be prepared. Try another one." };
  if (blob.size > MAX_PHOTO_BYTES) return { error: "The photo must be 5 MB or smaller." };
  return { blob, previewUrl: URL.createObjectURL(blob) };
}

/**
 * The one upload path, used after creating a tool and when editing one.
 * Throws when the upload or the server's check fails; the server deletes a
 * refused file itself.
 */
export async function uploadPhoto(
  toolId: Id<"tools">,
  blob: Blob,
  calls: {
    generateUploadUrl: (args: { toolId: Id<"tools"> }) => Promise<string>;
    setToolImage: (args: { toolId: Id<"tools">; storageId: Id<"_storage"> }) => Promise<null>;
  },
): Promise<void> {
  const url = await calls.generateUploadUrl({ toolId });
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
  if (!response.ok) throw clientRefusal("The upload failed.", "Try again.");
  const { storageId } = (await response.json()) as { storageId: Id<"_storage"> };
  await calls.setToolImage({ toolId, storageId });
}
