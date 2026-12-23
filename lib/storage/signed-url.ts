import "server-only";

import { cache } from "react";
import { getStorageClient } from "@/lib/storage/client";

/** List/card thumbnails — 2× for retina at size-14 (56px). */
export const THUMBNAIL_WIDTH = 112;

type Waiting = { path: string; done: (url: string | null) => void };

/**
 * One per page view. A page asks for dozens of links at once, so they are
 * collected for a moment and signed together instead of one request each.
 */
const linkQueue = cache(() => ({
  waiting: new Map<string, Waiting[]>(),
  /** The same picture is often used by many shots. */
  asked: new Map<string, Promise<string | null>>(),
}));

async function signTogether(bucket: string, seconds: number, waiting: Waiting[]): Promise<void> {
  const links = new Map<string, string>();
  const paths = [...new Set(waiting.map((item) => item.path))];
  try {
    const supabase = await getStorageClient();
    for (let i = 0; i < paths.length; i += 200) {
      const { data, error } = await supabase.storage
        .from(bucket)
        .createSignedUrls(paths.slice(i, i + 200), seconds);
      if (error) console.warn("[storage] signed URLs failed", { bucket, message: error.message });
      for (const row of data ?? []) {
        if (row.path && row.signedUrl) links.set(row.path, row.signedUrl);
      }
    }
  } catch (error) {
    console.warn("[storage] signed URLs exception", {
      bucket,
      message: error instanceof Error ? error.message : String(error),
    });
  }
  for (const item of waiting) item.done(links.get(item.path) ?? null);
}

export function getSignedUrl(
  bucket: string,
  storagePath: string,
  expiresInSeconds = 3600,
): Promise<string | null> {
  const queue = linkQueue();
  const key = `${bucket}:${expiresInSeconds}`;
  const linkKey = `${key}:${storagePath}`;
  const asked = queue.asked.get(linkKey);
  if (asked) return asked;
  const link = new Promise<string | null>((done) => {
    const waiting = queue.waiting.get(key);
    if (waiting) {
      waiting.push({ path: storagePath, done });
      return;
    }
    const started = [{ path: storagePath, done }];
    queue.waiting.set(key, started);
    setTimeout(() => {
      queue.waiting.delete(key);
      void signTogether(bucket, expiresInSeconds, started);
    }, 0);
  });
  queue.asked.set(linkKey, link);
  return link;
}

/** Signed URL with storage resize transform — same path as References panel, thumbnail width. */
export async function getThumbnailSignedUrl(
  bucket: string,
  storagePath: string,
  width = THUMBNAIL_WIDTH,
  expiresInSeconds = 3600,
): Promise<string | null> {
  try {
    const supabase = await getStorageClient();
    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUrl(storagePath, expiresInSeconds, {
        transform: { width, resize: "cover", quality: 80 },
      });

    if (error) {
      // Non-image assets may reject transforms — fall back to full signed URL.
      return getSignedUrl(bucket, storagePath, expiresInSeconds);
    }
    return data?.signedUrl ?? null;
  } catch {
    return getSignedUrl(bucket, storagePath, expiresInSeconds);
  }
}
