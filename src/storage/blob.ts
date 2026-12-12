/**
 * File storage behind a small interface so Vercel Blob can be swapped for an
 * S3-compatible store (OSS, MinIO) when Curia moves into mainland China.
 * Attachments are private: browsers upload directly (bypassing Vercel's
 * 4.5 MB request limit) and download through an authenticated route.
 */
import { get } from "@vercel/blob";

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

export async function openPrivateBlob(url: string) {
  const result = await get(url, { access: "private" });
  if (!result || result.statusCode !== 200) return null;
  return result;
}
