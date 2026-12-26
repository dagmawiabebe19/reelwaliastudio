import { NextResponse } from "next/server";
import { getActiveUserId } from "@/lib/auth/getUser";
import { getDbClient } from "@/lib/db/client";
import { listEpisodesBySeries } from "@/lib/db/episodes";
import { verifySeriesOwnership } from "@/lib/db/ingredients";
import { getSeries } from "@/lib/db/series";
import { pickFinished, showZipName, type FinishedList } from "@/lib/export/finished";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseUuid } from "@/lib/validation/uuid";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Every finished episode of a show, with links that work for an hour. Free. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const userId = await getActiveUserId();
    const seriesId = parseUuid((await params).id, "series");
    await verifySeriesOwnership(seriesId);
    const [series, episodes, db] = await Promise.all([
      getSeries(seriesId),
      listEpisodesBySeries(seriesId, "active"),
      getDbClient(),
    ]);
    if (!series) return NextResponse.json({ error: "Show not found." }, { status: 404 });

    const { data: exports, error } = await db
      .from("episode_exports")
      .select("episode_id, asset_id, status, created_at")
      .in("episode_id", episodes.map((episode) => episode.id))
      .eq("status", "ready")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);

    const finished = pickFinished(episodes, exports ?? []);
    const { data: assets, error: assetError } = await db
      .from("assets")
      .select("id, bucket, storage_path")
      .in("id", finished.map((item) => item.assetId))
      .eq("owner_id", userId);
    if (assetError) throw new Error(assetError.message);

    const storage = createAdminClient().storage;
    const files = await Promise.all(
      finished.map(async ({ name, assetId }) => {
        const asset = assets?.find((row) => row.id === assetId);
        const link = asset && (await storage.from(asset.bucket).createSignedUrl(asset.storage_path, 3600));
        if (!link?.data) throw new Error(`Could not prepare ${name}.`);
        return { name, url: link.data.signedUrl };
      }),
    );
    const list: FinishedList = {
      fileName: showZipName(series.title),
      files,
      missing: episodes.length - files.length,
    };
    return NextResponse.json(list, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load the episodes.";
    return NextResponse.json({ error: message }, { status: message === "Not authenticated" ? 401 : 400 });
  }
}
