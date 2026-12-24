import "server-only";

import { after } from "next/server";
import { getActiveUserId } from "@/lib/auth/getUser";
import { verifyEpisodeOwnership } from "@/lib/db/audio-lines";
import { assertWithinLimits } from "@/lib/credits/limits";
import { filmFinishUsd, listChosenClips, startFilm } from "@/lib/export/start-film";
import { assertSeriesBuilderReady } from "@/lib/film/store";
import { REVIEW_USD } from "@/lib/review/rules";
import { reviewsReady } from "@/lib/review/store";
import { runVideoJobs } from "@/lib/video-jobs";

/** `approvedUsd` is the edit, music, sound and Exec note price the user saw. */
export async function queueEpisodeFilmExport(
  episodeId: string,
  seriesId: string,
  approvedUsd: number,
): Promise<string> {
  await verifyEpisodeOwnership(episodeId);
  const userId = await getActiveUserId();
  await assertSeriesBuilderReady();
  const finish = await filmFinishUsd(episodeId, await listChosenClips(episodeId));
  const usd = finish + ((await reviewsReady()) ? REVIEW_USD : 0);
  if (!(usd <= approvedUsd + 0.005)) {
    throw new Error("The cost changed since you opened this page. Check the new price and try again.");
  }
  if (usd > 0) await assertWithinLimits({ userId, episodeId, addUsd: usd });
  const exportId = await startFilm({ episodeId, seriesId, userId });
  after(() => runVideoJobs());
  return exportId;
}
