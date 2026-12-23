import "server-only";

import { after } from "next/server";
import type { ExportJobParams } from "@/lib/ai/video/providers/types";
import { MERGE_ENDPOINT } from "@/lib/ai/video/providers/fal";
import { getActiveUserId } from "@/lib/auth/getUser";
import { verifyEpisodeOwnership } from "@/lib/db/audio-lines";
import { createEpisodeExport, updateEpisodeExport } from "@/lib/db/episode-exports";
import { getEpisode } from "@/lib/db/episodes";
import { getSeries } from "@/lib/db/series";
import { listStarredTakesByEpisode, type TakeWithAsset } from "@/lib/db/takes";
import { runVideoJobs } from "@/lib/video-jobs";
import { assertVideoJobsReady, insertVideoJob } from "@/lib/video-jobs/store";

/** fal bills $0.00017 per compute second; a short episode is well under a cent. */
const MERGE_ESTIMATE_USD = 0.01;

/** Starred takes in story order, ready to merge. */
export function buildExportParams(input: {
  episodeId: string;
  episodeTitle: string;
  orientation: string;
  takes: TakeWithAsset[];
}): ExportJobParams {
  const clips = input.takes
    .filter((take) => take.media_type === "video" && take.assets)
    .map((take) => ({
      bucket: take.assets!.bucket,
      storagePath: take.assets!.storage_path,
      durationSeconds: Number(take.duration_seconds ?? 0),
      hasAudio: Boolean(take.has_audio),
    }));
  if (!clips.length) throw new Error("Star at least one finished video take first.");
  if (clips.some((clip) => !(clip.durationSeconds > 0))) {
    throw new Error("A starred take has no saved length, so the film can't be checked. Regenerate it.");
  }
  const portrait = input.orientation === "portrait";
  return {
    episodeId: input.episodeId,
    episodeTitle: input.episodeTitle,
    clips,
    width: portrait ? 720 : 1280,
    height: portrait ? 1280 : 720,
  };
}

export async function queueEpisodeFilmExport(episodeId: string, seriesId: string): Promise<string> {
  await verifyEpisodeOwnership(episodeId);
  const [userId, episode, series, takes] = await Promise.all([
    getActiveUserId(),
    getEpisode(episodeId),
    getSeries(seriesId),
    listStarredTakesByEpisode(episodeId),
  ]);
  if (!episode || !series) throw new Error("Episode or series not found.");
  const params = buildExportParams({
    episodeId,
    episodeTitle: episode.title,
    orientation: series.default_orientation,
    takes,
  });

  // One shot needs no merging: the film is that take.
  if (params.clips.length === 1) {
    const only = takes.find((take) => take.media_type === "video" && take.assets)!;
    const ready = await createEpisodeExport(episodeId);
    await updateEpisodeExport(ready.id, { status: "ready", asset_id: only.assets!.id });
    return ready.id;
  }

  if (!process.env.FAL_KEY?.trim()) throw new Error("Film export needs FAL_KEY.");
  await assertVideoJobsReady();
  const film = await createEpisodeExport(episodeId);
  try {
    await insertVideoJob({
      kind: "export",
      export_id: film.id,
      user_id: userId,
      provider: "fal-merge",
      model: MERGE_ENDPOINT,
      params,
      state: "queued",
      estimate_usd: MERGE_ESTIMATE_USD,
    });
  } catch (error) {
    await updateEpisodeExport(film.id, {
      status: "failed",
      error_message: error instanceof Error ? error.message : "Export failed.",
    });
    throw error;
  }
  after(() => runVideoJobs());
  return film.id;
}
