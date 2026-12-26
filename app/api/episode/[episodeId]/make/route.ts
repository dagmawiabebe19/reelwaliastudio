import { after, NextResponse } from "next/server";
import { adFileName } from "@/lib/ads/settings";
import { getActiveUserId } from "@/lib/auth/getUser";
import { getPriceUnit } from "@/lib/credits/limits";
import { priceIn } from "@/lib/credits/price";
import { getAsset } from "@/lib/db/assets";
import { verifyEpisodeOwnership } from "@/lib/db/audio-lines";
import { getLatestEpisodeExport } from "@/lib/db/episode-exports";
import { getEpisode } from "@/lib/db/episodes";
import { getSeries } from "@/lib/db/series";
import { toBible } from "@/lib/episode-plan/series";
import { picturesPrice } from "@/lib/episode-plan/picture-price";
import { listMissingPictures } from "@/lib/episode-plan/pictures";
import { getLatestRun } from "@/lib/episode-runs/store";
import { planEpisodeRun } from "@/lib/episode-runs/start";
import type { MakeStatus } from "@/lib/episode-runs/status";
import { listChosenClips } from "@/lib/export/start-film";
import { filmShots } from "@/lib/film/film-shots";
import { episodeFileName } from "@/lib/export/names";
import { getReviewStatus } from "@/lib/review/status";
import type { ClipCheck } from "@/lib/film/clip-review";
import { getFinish } from "@/lib/film/store";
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

    const [run, film, plan, pictures, chosen, unit, series] = await Promise.all([
      getLatestRun(episodeId),
      getLatestEpisodeExport(episodeId),
      planEpisodeRun(episode.series_id, episodeId),
      listMissingPictures(episode.series_id, episodeId),
      listChosenClips(episodeId),
      getPriceUnit(userId),
      getSeries(episode.series_id),
    ]);

    const { ad } = toBible(series?.bible);
    const version = ad?.versions.findIndex((item) => item.episodeId === episodeId) ?? -1;

    // Before the migration there is nothing to show, and the page still works.
    const finish = film ? await getFinish(film.id) : null;
    const runItems = run?.status === "making" ? run.items : [];
    const chosenIds = chosen.map((take) => take.id);
    const checkIds = [...new Set([...chosenIds, ...runItems.flatMap((item) => item.takeId ?? [])])];
    const { data: checkRows } = checkIds.length
      ? await createAdminClient().from("clip_checks").select("*").in("take_id", checkIds)
      : { data: [] };
    const checks = (checkRows ?? []) as ClipCheck[];
    const titles = new Map((run?.items ?? []).map((item) => [item.takeId, item.title]));

    const active = run?.status === "making" || run?.status === "joining";
    if (active || film?.status === "pending" || plan.running.length) {
      after(() => runVideoJobsFromPage());
    }

    const usesOldClip =
      film?.status === "ready" &&
      chosen.length > 0 &&
      (await filmShots(film.id)).some((shot) => shot.takeId && !chosenIds.includes(shot.takeId));

    let filmUrls: MakeStatus["film"] = null;
    if (film?.status === "ready" && film.asset_id) {
      const asset = await getAsset(film.asset_id);
      if (asset) {
        const name = series && version >= 0 ? adFileName(series.title, version) : episodeFileName(episode);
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
            note: finish?.note ?? null,
            // A clip was swapped after this version was joined, or it still has an older version of a scene.
            outdated: chosen.some((take) => take.updated_at > film.created_at) || usesOldClip,
          };
        }
      }
    }

    const review =
      film?.status === "ready"
        ? await getReviewStatus({ seriesId: episode.series_id, episodeId, exportId: film.id, chosen, unit })
        : null;

    const picturesCost = picturesPrice(pictures);
    const status: MakeStatus = {
      version: process.env.STUDIO_VERSION ?? "",
      ad: Boolean(ad),
      review,
      run: run
        ? {
            status: run.status,
            // Old news once a later version is ready.
            message:
              film?.status === "ready" && run.export_id !== film.id && film.created_at > run.created_at
                ? null
                : run.message,
            createdAt: run.created_at,
          }
        : null,
      joining: film?.status === "pending",
      joinError: film?.status === "failed" ? film.error_message : null,
      finishing:
        film?.status === "pending" && finish
          ? finish.status === "mixing"
            ? "mixing"
            : finish.status === "new"
              ? "edit"
              : "sound"
          : null,
      checks: {
        checking: checks.filter((check) => check.status === "checking").length,
        done: checks.filter((check) => check.status !== "checking").length,
        remaking: runItems
          .filter((item) => item.remade && item.fallbackTakeId && !checks.some((c) => c.take_id === item.takeId))
          .map((item) => item.title),
        notes: checks
          .filter((check) => check.serious && chosenIds.includes(check.take_id))
          .map((check) => ({ title: titles.get(check.take_id) ?? "A clip", problems: check.problems })),
      },
      film: filmUrls,
      shots: plan.shotCount,
      finished: plan.finished,
      running: plan.running.length,
      seconds: plan.seconds,
      cost: priceIn(unit, plan.totalUsd, plan.totalCredits),
      remakeCost: unit === "usd" ? plan.remakeUsd : 0,
      freeRemakes: unit === "credits" && plan.ready.length > 0,
      problems: plan.problems,
      pictures: {
        cost: priceIn(unit, picturesCost.usd, picturesCost.credits),
        items: pictures.map((need) => ({
          name: need.item.name,
          kind: need.kind,
          busy: need.busy,
          failed: need.failed,
        })),
      },
    };
    return NextResponse.json(status);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load this episode.";
    return NextResponse.json({ error: message }, { status: message === "Not authenticated" ? 401 : 400 });
  }
}
