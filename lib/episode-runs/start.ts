import "server-only";

import { planEpisodeBatchGeneration } from "@/lib/ai/generation/episode-batch";
import { queueTakes } from "@/lib/ai/generation/run";
import { assertWithinLimits, getPriceUnit } from "@/lib/credits/limits";
import { assertSufficientCredits } from "@/lib/credits/meter";
import { listScenesByEpisode } from "@/lib/db/scenes";
import { listTakesForScenes } from "@/lib/db/takes";
import type { RunItem } from "@/lib/episode-runs/decide";
import { assertEpisodeRunsReady, insertRun, updateRun } from "@/lib/episode-runs/store";
import { filmFinishUsd, listChosenClips, listCurrentScenes } from "@/lib/export/start-film";
import { EDIT_USD } from "@/lib/film/edit-rules";
import { CHECK_USD, remakeAllowanceUsd } from "@/lib/film/clip-review";
import { soundUsd } from "@/lib/film/sound-plan";
import { assertSeriesBuilderReady } from "@/lib/film/store";
import { priceApproved, priceIn } from "@/lib/credits/price";
import { usdToCredits } from "@/lib/credits/pricing";
import { REVIEW_USD } from "@/lib/review/rules";
import { reviewsReady } from "@/lib/review/store";
import { assertVideoJobsReady, takeIdsWithVideoJobs } from "@/lib/video-jobs/store";

/** What "Make episode" would do and cost right now. Free. */
export async function planEpisodeRun(seriesId: string, episodeId: string) {
  // One version of each scene. An older version is never made, counted or joined.
  const [all, current] = await Promise.all([listScenesByEpisode(episodeId), listCurrentScenes(episodeId)]);
  const scenes = current.scenes.flatMap(({ id }) => all.find((scene) => scene.id === id) ?? []);
  const takes = await listTakesForScenes(scenes.map((scene) => scene.id));
  const pending = takes.filter((take) => take.status === "pending");
  const owned = await takeIdsWithVideoJobs(pending.map((take) => take.id));

  const running: RunItem[] = [];
  const toMake: string[] = [];
  let finished = 0;
  for (const scene of scenes) {
    const mine = takes.filter((take) => take.scene_id === scene.id);
    // Clips already being made are waited for, not paid for twice.
    const busy = mine.find((take) => take.status === "pending" && owned.has(take.id));
    if (busy) {
      running.push({ sceneId: scene.id, title: scene.title, takeId: busy.id, retried: false });
    } else if (mine.some((take) => take.status === "ready" && take.media_type === "video")) {
      finished += 1;
    } else {
      toMake.push(scene.id);
    }
  }
  const plan = toMake.length
    ? await planEpisodeBatchGeneration({
        seriesId,
        episodeId,
        quality: "final",
        forceQuality: true,
        ignorePendingTakes: true,
        sceneIds: toMake,
      })
    : null;
  const seconds = scenes.reduce((sum, scene) => sum + Number(scene.duration_seconds ?? 0), 0);
  const ready = plan?.ready ?? [];
  const clipsUsd = plan?.totalUsd ?? 0;
  // New clips always mean a new edit and new music. Otherwise the last ones may still fit.
  const finishUsd = !scenes.length
    ? 0
    : toMake.length || running.length
      ? EDIT_USD + soundUsd(seconds)
      : await filmFinishUsd(episodeId, await listChosenClips(episodeId));
  const checksUsd = (ready.length + running.length) * CHECK_USD;
  const reviewUsd = scenes.length && (await reviewsReady()) ? REVIEW_USD : 0;
  return {
    shotCount: scenes.length,
    finished,
    running,
    ready,
    problems: (plan?.skipped ?? []).map((shot) => ({ title: shot.title, reason: shot.reason })),
    clipsUsd,
    finishUsd,
    checksUsd,
    reviewUsd,
    totalUsd: clipsUsd + finishUsd + checksUsd + reviewUsd,
    /** On top of the total, only if a clip fails its quality check. */
    remakeUsd: remakeAllowanceUsd(ready.map((shot) => shot.estimateUsd)),
    totalCredits: (plan?.totalEstimate ?? 0) + usdToCredits(finishUsd + reviewUsd) + ready.length,
    seconds,
  };
}

/** Start making every missing clip. `approved` is the price the user saw and accepted, in their own unit. */
export async function startEpisodeRun(input: {
  seriesId: string;
  episodeId: string;
  userId: string;
  approved: number;
  approvedRemake: number;
}): Promise<void> {
  // Before any paid work, so a missing migration can never cost money.
  await Promise.all([assertVideoJobsReady(), assertEpisodeRunsReady(), assertSeriesBuilderReady()]);
  const plan = await planEpisodeRun(input.seriesId, input.episodeId);
  if (!plan.shotCount) throw new Error("This episode has no shots yet.");
  if (plan.problems.length) {
    const first = plan.problems[0];
    throw new Error(`Some shots aren't ready. ${first.title}: ${first.reason}`);
  }
  const unit = await getPriceUnit(input.userId);
  if (!priceApproved(priceIn(unit, plan.totalUsd, plan.totalCredits), input.approved)) {
    throw new Error("The cost changed since you opened this page. Check the new price and try again.");
  }
  if (plan.totalUsd > 0) {
    await assertWithinLimits({
      userId: input.userId,
      episodeId: input.episodeId,
      addUsd: plan.totalUsd,
    });
    await assertSufficientCredits(input.userId, plan.totalCredits);
  }

  const items: RunItem[] = [
    ...plan.ready.map((shot) => ({
      sceneId: shot.sceneId,
      title: shot.title,
      takeId: null,
      retried: false,
    })),
    ...plan.running,
  ];
  const run = await insertRun({
    episode_id: input.episodeId,
    series_id: input.seriesId,
    user_id: input.userId,
    items,
    estimate_usd: plan.totalUsd,
    // Free for customers, so there is nothing for them to approve.
    remake_usd: unit === "credits" ? plan.remakeUsd : Math.min(plan.remakeUsd, input.approvedRemake),
  });
  try {
    for (const shot of plan.ready) {
      const item = items.find((entry) => entry.sceneId === shot.sceneId)!;
      try {
        [item.takeId] = await queueTakes(shot.params, input.userId);
      } catch (error) {
        item.error = error instanceof Error ? error.message : "This clip could not be started.";
      }
      await updateRun(run.id, { items });
    }
  } finally {
    await updateRun(run.id, { locked_until: new Date().toISOString() });
  }
}
