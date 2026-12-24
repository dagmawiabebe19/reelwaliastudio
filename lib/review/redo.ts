import "server-only";

import { planEpisodeBatchGeneration } from "@/lib/ai/generation/episode-batch";
import { queueTakes } from "@/lib/ai/generation/run";
import { assertWithinLimits, getPriceUnit } from "@/lib/credits/limits";
import { priceApproved, priceIn, type PriceUnit } from "@/lib/credits/price";
import { assertSufficientCredits } from "@/lib/credits/meter";
import { usdToCredits } from "@/lib/credits/pricing";
import { getLatestEpisodeExport } from "@/lib/db/episode-exports";
import type { TakeWithAsset } from "@/lib/db/takes";
import type { RunItem } from "@/lib/episode-runs/decide";
import { getLatestRun, insertRun, updateRun } from "@/lib/episode-runs/store";
import { listChosenClips, listCurrentScenes } from "@/lib/export/start-film";
import { CHECK_USD } from "@/lib/film/clip-review";
import { EDIT_USD, sameTakes } from "@/lib/film/edit-rules";
import { soundUsd } from "@/lib/film/sound-plan";
import { lastFinish } from "@/lib/film/store";
import { REVIEW_USD, shotCorrection, sortNotes, type RedoView, type ReviewNote } from "@/lib/review/rules";
import { claimNotes, listNotes, settleNotes } from "@/lib/review/store";

/** What "Redo from notes" would do and cost right now. Free. Null when no open note asks for a change. */
export async function planRedo(input: {
  seriesId: string;
  episodeId: string;
  notes: ReviewNote[];
  chosen: TakeWithAsset[];
  unit: PriceUnit;
  /** Note numbers. Empty means every open note. */
  only?: number[];
}) {
  const { replacedBy } = await listCurrentScenes(input.episodeId);
  // A note on an older version of a scene is about the version in use now.
  const placed = input.notes.map((note) => ({
    ...note,
    scene_id: note.scene_id && (replacedBy.get(note.scene_id) ?? note.scene_id),
  }));
  const { byScene, unplaced, edit, music } = sortNotes(placed, input.only);
  if (!byScene.size && !unplaced.length && !edit.length && !music.length) return null;
  const batch = byScene.size
    ? await planEpisodeBatchGeneration({
        seriesId: input.seriesId,
        episodeId: input.episodeId,
        quality: "final",
        forceQuality: true,
        ignorePendingTakes: true,
        sceneIds: [...byScene.keys()],
      })
    : null;
  const ready = batch?.ready ?? [];
  const skipped = batch?.skipped ?? [];
  const planned = new Set([...ready, ...skipped].map((shot) => shot.sceneId));
  const problems = [
    ...skipped.map((shot) => `${shot.title}: ${shot.reason}`),
    ...unplaced.map((note) => `Note ${note.number} is not on a shot. Delete it and add it again on the video.`),
    ...[...byScene]
      .filter(([sceneId]) => !planned.has(sceneId))
      .map(([, list]) => `Note ${list[0].number} is on a shot that is no longer in the episode.`),
  ];

  const lengths = input.chosen.map((take) => {
    const again = ready.find((shot) => shot.sceneId === take.scene_id);
    return Number(again?.params.durationSeconds ?? take.duration_seconds ?? 0);
  });
  const newMusic = music.some((note) => note.target === "music");
  const fullMusic = soundUsd(lengths.reduce((sum, seconds) => sum + seconds, 0));
  const before = await lastFinish(input.episodeId);
  // A new clip or an edit note means a new edit, and the score is made for the edit.
  const keepsEdit =
    !ready.length && !edit.length && sameTakes(before?.plan.cut?.takes, input.chosen.map((take) => take.id));
  const keepsMusic = keepsEdit && !newMusic && Boolean(before?.tracks.length);
  const finishUsd = (keepsEdit ? 0 : EDIT_USD) + (keepsMusic ? 0 : fullMusic);
  const usd = (batch?.totalUsd ?? 0) + ready.length * CHECK_USD + finishUsd + REVIEW_USD;
  const credits = (batch?.totalEstimate ?? 0) + ready.length + usdToCredits(finishUsd + REVIEW_USD);
  const used = [...[...byScene.values()].flat(), ...edit, ...music];
  const view: RedoView = {
    numbers: used.map((note) => note.number).sort((a, b) => a - b),
    shots: ready.map((shot) => shot.title),
    edit: !keepsEdit,
    music: !keepsMusic,
    volume: music.some((note) => note.target === "quieter")
      ? "quieter"
      : music.some((note) => note.target === "louder")
        ? "louder"
        : null,
    cost: priceIn(input.unit, usd, credits),
    problems,
  };
  return {
    view,
    ready,
    byScene,
    noteIds: used.map((note) => note.id),
    usd,
    credits,
  };
}

/** Remake the shots, edit and music the notes are about. `approved` is the price the user saw, in their own unit. */
export async function startRedo(input: {
  seriesId: string;
  episodeId: string;
  userId: string;
  approved: number;
  only?: number[];
}): Promise<RedoView> {
  const [notes, chosen, last, film, unit] = await Promise.all([
    listNotes(input.episodeId),
    listChosenClips(input.episodeId),
    getLatestRun(input.episodeId),
    getLatestEpisodeExport(input.episodeId),
    getPriceUnit(input.userId),
  ]);
  if (last?.status === "making" || last?.status === "joining" || film?.status === "pending") {
    throw new Error("This episode is still being made. Wait for it to finish, then redo it.");
  }
  const plan = await planRedo({ ...input, notes, chosen, unit });
  if (!plan) throw new Error("There are no open notes to redo.");
  if (plan.view.problems.length) throw new Error(plan.view.problems[0]);
  if (!priceApproved(plan.view.cost, input.approved)) {
    throw new Error("The cost changed since you saw it. Check the new price and try again.");
  }
  await assertWithinLimits({
    userId: input.userId,
    episodeId: input.episodeId,
    addUsd: plan.usd,
  });
  await assertSufficientCredits(input.userId, plan.credits);

  const items: RunItem[] = plan.ready.map((shot) => ({
    sceneId: shot.sceneId,
    title: shot.title,
    takeId: null,
    retried: false,
    redoOf: chosen.find((take) => take.scene_id === shot.sceneId)?.id ?? null,
  }));
  const run = await insertRun({
    episode_id: input.episodeId,
    series_id: input.seriesId,
    user_id: input.userId,
    items,
    estimate_usd: plan.usd,
    // Remakes were not part of the price, so a redo never makes a shot twice.
    remake_usd: 0,
  });
  try {
    await claimNotes(run.id, plan.noteIds);
  } catch (error) {
    await settleNotes(run.id, "open").catch(() => undefined);
    const message = error instanceof Error ? error.message : "The redo could not start.";
    await updateRun(run.id, { status: "attention", message, locked_until: new Date().toISOString() });
    throw error;
  }
  try {
    for (const shot of plan.ready) {
      const item = items.find((entry) => entry.sceneId === shot.sceneId)!;
      const earlier = notes.filter(
        (note) => note.scene_id === shot.sceneId && note.status === "redone" && note.target === "shot",
      );
      try {
        [item.takeId] = await queueTakes(
          { ...shot.params, correction: shotCorrection(plan.byScene.get(shot.sceneId)!, earlier) },
          input.userId,
        );
      } catch (error) {
        item.error = error instanceof Error ? error.message : "This clip could not be started.";
      }
      await updateRun(run.id, { items });
    }
  } finally {
    await updateRun(run.id, { locked_until: new Date().toISOString() });
  }
  return plan.view;
}
