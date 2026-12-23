import "server-only";

import { randomUUID } from "node:crypto";
import { listScreenplayScenes, queryScreenplayBySeries } from "@/lib/db/screenplays";
import { MAX_SCREENPLAY_CHARS } from "@/lib/episode-plan/screenplay";
import { getStorageClient } from "@/lib/storage/client";

const BUCKET = "references";

/** Keep the script's words, so every later episode is adapted from the real pages. */
export async function storeScript(userId: string, text: string): Promise<string> {
  const path = `${userId}/screenplays/${randomUUID()}.txt`;
  const { error } = await (await getStorageClient()).storage
    .from(BUCKET)
    .upload(path, Buffer.from(text, "utf8"), { contentType: "text/plain; charset=utf-8" });
  if (error) throw new Error("The screenplay could not be saved. Try again.");
  return path;
}

/** The show's screenplay, or "" when it has none. The caller checks who owns the show. */
export async function loadScript(seriesId: string): Promise<string> {
  const saved = await queryScreenplayBySeries(seriesId);
  if (!saved) return "";
  if (saved.format === "txt") {
    const { data, error } = await (await getStorageClient()).storage.from(BUCKET).download(saved.storage_path);
    // Stop here: writing on without the script would invent a different story.
    if (error || !data) throw new Error("This show's screenplay could not be opened. Try again.");
    return (await data.text()).slice(0, MAX_SCREENPLAY_CHARS);
  }
  const scenes = await listScreenplayScenes(saved.id);
  return scenes.map((scene) => scene.full_text).join("\n\n").slice(0, MAX_SCREENPLAY_CHARS);
}

/** Close enough for a price, without opening the file. */
export async function savedScriptChars(seriesId: string): Promise<number> {
  const saved = await queryScreenplayBySeries(seriesId);
  return saved ? Math.min(MAX_SCREENPLAY_CHARS, (saved.page_count_est ?? 0) * 2500) : 0;
}
