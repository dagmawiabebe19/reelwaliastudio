import "server-only";

import { getDbClient } from "@/lib/db/client";
import { parseSeriesKeyArtAsset, type StorageAssetRef } from "@/lib/dashboard/episode-thumbnails";
import { getThumbnailSignedUrl } from "@/lib/storage/signed-url";

/** A picture for each show: its key art, or else the first finished cast or place picture. */
export async function getShowPosters(showIds: string[]): Promise<Map<string, string>> {
  const posters = new Map<string, string>();
  if (!showIds.length) return posters;
  const supabase = await getDbClient();
  const [art, pictures] = await Promise.all([
    supabase
      .from("series")
      .select("id, key_art:thumbnail_asset_id(bucket, storage_path, media_type)")
      .in("id", showIds),
    supabase
      .from("ingredients")
      .select("series_id, kind, assets!inner(bucket, storage_path, media_type)")
      .in("series_id", showIds)
      .in("kind", ["character", "location"])
      .order("created_at", { ascending: true })
      .limit(500),
  ]);
  const chosen = new Map<string, StorageAssetRef>();
  type Row = { id?: string; series_id?: string; key_art?: unknown; assets?: unknown };
  for (const row of (art.data ?? []) as unknown as Row[]) {
    const asset = parseSeriesKeyArtAsset(row.key_art as StorageAssetRef | StorageAssetRef[] | null);
    if (asset) chosen.set(row.id!, asset);
  }
  for (const row of (pictures.data ?? []) as unknown as Row[]) {
    if (chosen.has(row.series_id!)) continue;
    const asset = parseSeriesKeyArtAsset(row.assets as StorageAssetRef | StorageAssetRef[] | null);
    if (asset) chosen.set(row.series_id!, asset);
  }
  await Promise.all(
    [...chosen].map(async ([id, asset]) => {
      const url = await getThumbnailSignedUrl(asset.bucket, asset.storage_path, 400);
      if (url) posters.set(id, url);
    }),
  );
  return posters;
}
