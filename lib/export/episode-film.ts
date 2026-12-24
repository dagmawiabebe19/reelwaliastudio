import "server-only";

import { after } from "next/server";
import { getActiveUserId } from "@/lib/auth/getUser";
import { verifyEpisodeOwnership } from "@/lib/db/audio-lines";
import { assertWithinLimits, getPriceUnit } from "@/lib/credits/limits";
import { priceApproved, priceIn } from "@/lib/credits/price";
import { getEpisode } from "@/lib/db/episodes";
import { filmFinishUsd, listChosenClips, startFilm } from "@/lib/export/start-film";
import { assertSeriesBuilderReady } from "@/lib/film/store";
import { REVIEW_USD } from "@/lib/review/rules";
import { reviewsReady } from "@/lib/review/store";
import { runVideoJobs } from "@/lib/video-jobs";

/** `approved` is the edit, music, sound and Exec note price the user saw, in their own unit. */
export async function queueEpisodeFilmExport(episodeId: string, approved: number): Promise<string> {
  await verifyEpisodeOwnership(episodeId);
  // Never from the browser, or one creator could read another's music notes.
  const seriesId = (await getEpisode(episodeId))?.series_id;
  if (!seriesId) throw new Error("Episode not found.");
  const userId = await getActiveUserId();
  await assertSeriesBuilderReady();
  const finish = await filmFinishUsd(episodeId, await listChosenClips(episodeId));
  const usd = finish + ((await reviewsReady()) ? REVIEW_USD : 0);
  if (!priceApproved(priceIn(await getPriceUnit(userId), usd), approved)) {
    throw new Error("The cost changed since you opened this page. Check the new price and try again.");
  }
  if (usd > 0) await assertWithinLimits({ userId, episodeId, addUsd: usd });
  const exportId = await startFilm({ episodeId, seriesId, userId });
  after(() => runVideoJobs());
  return exportId;
}
