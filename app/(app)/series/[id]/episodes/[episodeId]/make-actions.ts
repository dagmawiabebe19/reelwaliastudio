"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { getActiveUserId } from "@/lib/auth/getUser";
import { formatActionError } from "@/lib/credits/action-result";
import { verifyEpisodeOwnership } from "@/lib/db/audio-lines";
import { getEpisode } from "@/lib/db/episodes";
import { makeMissingPictures } from "@/lib/episode-plan/pictures";
import { startEpisodeRun } from "@/lib/episode-runs/start";
import { checkRateLimit } from "@/lib/rate-limit";
import { parseUuid } from "@/lib/validation/uuid";
import { runVideoJobs } from "@/lib/video-jobs";

async function open(episodeId: string, action: string) {
  const userId = await getActiveUserId();
  parseUuid(episodeId, "episodeId");
  await verifyEpisodeOwnership(episodeId);
  const episode = await getEpisode(episodeId);
  if (!episode) throw new Error("Episode not found.");
  if (!checkRateLimit(`${action}:${userId}`, 6, 60_000).ok) {
    throw new Error("Too many requests. Wait a minute and try again.");
  }
  return { userId, seriesId: episode.series_id };
}

/** Approval 2: make every missing clip at the price shown, then join them. */
export async function makeEpisodeAction(input: { episodeId: string; approvedUsd: number; approvedRemakeUsd: number }) {
  try {
    const { userId, seriesId } = await open(input.episodeId, "make-episode");
    if (![input.approvedUsd, input.approvedRemakeUsd].every((usd) => Number.isFinite(usd) && usd >= 0)) {
      return { error: "Check the price and try again." };
    }
    await startEpisodeRun({ ...input, seriesId, userId });
    after(() => runVideoJobs({ budgetMs: 150_000 }));
    revalidatePath(`/series/${seriesId}/episodes/${input.episodeId}`);
    return { success: true as const };
  } catch (error) {
    return formatActionError(error, "The episode could not be started.");
  }
}

export async function makePicturesAction(episodeId: string) {
  try {
    const { seriesId } = await open(episodeId, "make-pictures");
    after(() =>
      makeMissingPictures(seriesId, episodeId).catch((error) =>
        console.error("[episode-plan] pictures failed", error),
      ),
    );
    return { success: true as const };
  } catch (error) {
    return formatActionError(error, "The pictures could not be started.");
  }
}
