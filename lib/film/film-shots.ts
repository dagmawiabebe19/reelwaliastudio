import "server-only";

import type { ExportJobParams } from "@/lib/ai/video/providers/types";
import { getFinish } from "@/lib/film/store";
import { placeShots, type FilmShot, type PlacedShot } from "@/lib/review/rules";
import { createAdminClient } from "@/lib/supabase/admin";
import { findVideoJob } from "@/lib/video-jobs/store";

/** Films joined before shots were saved: find each clip again from the files that were joined. */
async function shotsFromFiles(exportId: string, rawAssetId: string | null): Promise<FilmShot[]> {
  const db = createAdminClient();
  const job = await findVideoJob("export_id", exportId);
  const clips = (job?.params as ExportJobParams | undefined)?.clips ?? [];
  const query = db.from("assets").select("id, storage_path");
  const { data: assets, error } = clips.length
    ? await query.in("storage_path", clips.map((clip) => clip.storagePath))
    : await query.eq("id", rawAssetId ?? "00000000-0000-0000-0000-000000000000");
  if (error) throw new Error(error.message);
  if (!assets?.length) return [];
  const { data: takes, error: takeError } = await db
    .from("takes")
    .select("id, asset_id, duration_seconds, scene_id, scenes:scene_id(title)")
    .in("asset_id", assets.map((asset) => asset.id));
  if (takeError) throw new Error(takeError.message);
  type Take = { id: string; asset_id: string; duration_seconds: number; scene_id: string; scenes: { title: string } | null };
  const all = (takes ?? []) as unknown as Take[];
  const paths = clips.length ? clips.map((clip) => clip.storagePath) : assets.map((asset) => asset.storage_path as string);
  return paths.map((storagePath, index) => {
    const asset = assets.find((item) => item.storage_path === storagePath);
    const take = all.find((item) => item.asset_id === asset?.id);
    return {
      sceneId: take?.scene_id ?? "",
      takeId: take?.id ?? "",
      title: take?.scenes?.title ?? `Shot ${index + 1}`,
      seconds: Number(clips[index]?.durationSeconds ?? take?.duration_seconds ?? 0),
    };
  });
}

/** Where each shot sits in this film, whenever it was made. */
export async function filmShots(exportId: string): Promise<PlacedShot[]> {
  const finish = await getFinish(exportId);
  if (finish?.plan.shots?.length) return placeShots(finish.plan.shots);
  const found = await shotsFromFiles(exportId, finish?.raw_asset_id ?? null);
  if (found.length) return placeShots(found);
  // The clips are gone. Their lengths still show where the cuts are.
  return placeShots(
    (finish?.plan.clipSeconds ?? []).map((seconds, index) => ({
      sceneId: "",
      takeId: "",
      title: `Shot ${index + 1}`,
      seconds,
    })),
  );
}
