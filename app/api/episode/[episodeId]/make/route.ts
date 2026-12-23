import { after, NextResponse } from "next/server";
import { getActiveUserId } from "@/lib/auth/getUser";
import { getMonthSpendUsd, getSpendLimits } from "@/lib/credits/limits";
import { getAsset } from "@/lib/db/assets";
import { verifyEpisodeOwnership } from "@/lib/db/audio-lines";
import { getLatestEpisodeExport } from "@/lib/db/episode-exports";
import { getEpisode } from "@/lib/db/episodes";
import { listMissingPictures, picturesUsd } from "@/lib/episode-plan/pictures";
import { getLatestRun } from "@/lib/episode-runs/store";
import { planEpisodeRun } from "@/lib/episode-runs/start";
import type { MakeStatus } from "@/lib/episode-runs/status";
import { listChosenClips } from "@/lib/export/start-film";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseUuid } from "@/lib/validation/uuid";
import { runVideoJobsFromPage } from "@/lib/video-jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** One answer to "what is the next step for this episode?" Free. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ episodeId: string }> },
) {
  try {
    const userId = await getActiveUserId();
    const episodeId = parseUuid((await params).episodeId, "episodeId");
    await verifyEpisodeOwnership(episodeId);
    const episode = await getEpisode(episodeId);
    if (!episode) return NextResponse.json({ error: "Episode not found." }, { status: 404 });

    const [run, film, plan, pictures, chosen, limits, monthUsd] = await Promise.all([
      getLatestRun(episodeId),
      getLatestEpisodeExport(episodeId),
      planEpisodeRun(episode.series_id, episodeId),
      listMissingPictures(episode.series_id, episodeId),
      listChosenClips(episodeId),
      getSpendLimits(userId),
      getMonthSpendUsd(userId),
    ]);

    const active = run?.status === "making" || run?.status === "joining";
    if (active || film?.status === "pending" || plan.running.length) {
      after(() => runVideoJobsFromPage());
    }

    let filmUrls: MakeStatus["film"] = null;
    if (film?.status === "ready" && film.asset_id) {
      const asset = await getAsset(film.asset_id);
      if (asset) {
        const name = `${episode.title.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "episode"}.mp4`;
        const bucket = createAdminClient().storage.from(asset.bucket);
        const [watch, download] = await Promise.all([
          bucket.createSignedUrl(asset.storage_path, 3600),
          bucket.createSignedUrl(asset.storage_path, 3600, { download: name }),
        ]);
        if (watch.data && download.data) {
          filmUrls = {
            id: film.id,
            watchUrl: watch.data.signedUrl,
            downloadUrl: download.data.signedUrl,
            // A clip was swapped after this version was joined.
            outdated: chosen.some((take) => take.updated_at > film.created_at),
          };
        }
      }
    }

    const status: MakeStatus = {
      run: run ? { status: run.status, message: run.message, createdAt: run.created_at } : null,
      joining: film?.status === "pending",
      joinError: film?.status === "failed" ? film.error_message : null,
      film: filmUrls,
      shots: plan.shotCount,
      finished: plan.finished,
      running: plan.running.length,
      seconds: plan.seconds,
      costUsd: plan.totalUsd,
      problems: plan.problems,
      pictures: {
        costUsd: picturesUsd(pictures),
        items: pictures.map((need) => ({
          name: need.item.name,
          kind: need.kind,
          busy: need.busy,
          failed: need.failed,
        })),
      },
      month: { usedUsd: monthUsd, limitUsd: limits.perMonthUsd },
    };
    return NextResponse.json(status);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load this episode.";
    return NextResponse.json({ error: message }, { status: message === "Not authenticated" ? 401 : 400 });
  }
}
