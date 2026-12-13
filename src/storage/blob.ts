/**
 * File storage behind a small interface so Vercel Blob can be swapped for an
 * S3-compatible store (OSS, MinIO) when Curia moves into mainland China.
 * Attachments are private: browsers upload directly (bypassing Vercel's
 * 4.5 MB request limit) and download through an authenticated route.
 */
import { del, get } from "@vercel/blob";

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

export const ALLOWED_CONTENT_TYPES = [
  "image/*",
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/zip",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
];

export function storageEnabled(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

/** True when `url` points into a Vercel Blob store (never an arbitrary URL from the client). */
export function isBlobUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname.endsWith(".blob.vercel-storage.com");
  } catch {
    return false;
  }
}

/**
 * Deletes stored files whose rows are already gone. Best effort: a failure
 * only leaves an unreachable file behind, so it is logged rather than thrown.
 */
export async function deleteBlobs(urls: string[]): Promise<void> {
  const blobs = urls.filter(isBlobUrl);
  if (blobs.length === 0 || !storageEnabled()) return;
  try {
    await del(blobs);
  } catch (error) {
    console.error("Failed to delete blobs; they are orphaned in the store:", blobs, error);
  }
}

export async function openPrivateBlob(url: string) {
  const result = await get(url, { access: "private" });
  if (!result || result.statusCode !== 200) return null;
  return result;
}
