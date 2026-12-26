import "server-only";

import { orientationToAspectRatio } from "@/lib/ai/orientation";
import { validateVideoReferences } from "@/lib/ai/generation/video-source";
import { getModelById, isModelConfigured, modelSetupMessage } from "@/lib/ai/registry";
import {
  clampVideoDuration,
  estimateVideoUsd,
  getVideoModel,
  type VideoModelSpec,
} from "@/lib/ai/video/catalog";
import type { TakeJobParams } from "@/lib/ai/video/providers/types";
import { normalizeSeedanceAudioMode, type SeedanceAudioMode } from "@/lib/ai/video/seedance-constants";
import { assertWithinLimits } from "@/lib/credits/limits";
import { reserveCreditsChecked } from "@/lib/credits/meter";
import { releaseReservation } from "@/lib/credits/mutations";
import { estimateVideoCredits } from "@/lib/credits/pricing";
import { listIngredientsBySeries } from "@/lib/db/ingredients";
import { effectiveOrientation, getScene } from "@/lib/db/scenes";
import { getSeries } from "@/lib/db/series";
import { createTake, markTakeFailed } from "@/lib/db/takes";
import { splitVoice } from "@/lib/episode-plan/plan";
import { listCurrentScenes } from "@/lib/export/start-film";
import { animeShotPrompt, isAnimeShow } from "@/lib/production/anime";
import { continuesShot, HELD_UNTIL } from "@/lib/production/blocking";
import { composeVideoPrompt, normalizeShotIntent } from "@/lib/production/prompts";
import { resolveSceneReferences } from "@/lib/production/resolve-references";
import { voicesForShot } from "@/lib/production/voices";
import { shotLessons } from "@/lib/review/learn-rules";
import { lessonRules } from "@/lib/review/lessons";
import { takeCreditReference } from "@/lib/video-jobs/settle";
import { assertVideoJobsReady, insertVideoJob, videoJobStore } from "@/lib/video-jobs/store";

export interface GenerateTakeParams {
  sceneId: string;
  seriesId: string;
  episodeId: string;
  modelId: string;
  resolution: string;
  durationSeconds: number;
  audioMode?: SeedanceAudioMode;
  shotIntent?: string | null;
  takeCount?: number;
  /** The director's notes on the last version, added to the shot's prompt. */
  correction?: string;
}

export function requireConfiguredVideoModel(modelId: string): VideoModelSpec {
  const spec = getVideoModel(modelId);
  const model = getModelById(modelId);
  if (!spec || !model) throw new Error("Choose a video model for this shot.");
  if (!isModelConfigured(model)) throw new Error(modelSetupMessage(model));
  return spec;
}

/**
 * Freeze everything the shot needs while the user is logged in. The job then runs
 * from this snapshot on the server, even if the page is closed or the shot is edited.
 */
async function snapshotShot(
  params: GenerateTakeParams,
  model: VideoModelSpec,
  userId: string,
): Promise<TakeJobParams> {
  const [scene, series, lessons] = await Promise.all([
    getScene(params.sceneId),
    getSeries(params.seriesId),
    lessonRules(userId, params.seriesId, ["shot"]),
  ]);
  if (!scene) throw new Error("Scene not found.");
  if (!series) throw new Error("Series not found.");

  await resolveSceneReferences({
    sceneId: params.sceneId,
    seriesId: params.seriesId,
    episodeId: params.episodeId,
    autoBind: true,
  });
  const check = await validateVideoReferences(params.sceneId, {
    seriesId: params.seriesId,
    episodeId: params.episodeId,
    maxImages: model.maxReferenceImages,
  });
  if (!check.ok) throw new Error(check.error);

  const audioMode =
    params.audioMode ?? normalizeSeedanceAudioMode(scene.audio_mode) ?? "ambient";
  const anime = isAnimeShow(series);
  const speaks = model.provider === "happywan" && audioMode === "full";
  const ingredients = speaks || anime ? await listIngredientsBySeries(params.seriesId) : [];
  const voices = speaks ? voicesForShot(scene.prompt ?? "", ingredients) : [];
  const order =
    model.provider === "happywan" && continuesShot(scene.prompt)
      ? (await listCurrentScenes(params.episodeId)).scenes.map(({ id }) => id)
      : [];
  const before = order[order.indexOf(params.sceneId) - 1];
  const shot = [
    composeVideoPrompt({
      scenePrompt: scene.prompt?.trim() || scene.title,
      shotIntent: normalizeShotIntent(params.shotIntent) ?? normalizeShotIntent(scene.shot_intent),
      audioMode,
    }),
    params.correction,
    shotLessons(lessons),
  ]
    .filter(Boolean)
    .join("\n\n");
  return {
    sceneId: params.sceneId,
    ...(voices.length ? { voices } : {}),
    ...(anime ? { anime } : {}),
    ...(before ? { follows: { sceneId: before } } : {}),
    prompt: anime
      ? animeShotPrompt(
          shot,
          ingredients
            .filter((item) => item.kind === "character")
            .map((item) => ({ name: item.name, look: splitVoice(item.description ?? "").look })),
        )
      : shot,
    references: check.references.map(({ label, bucket, storagePath }) => ({
      label,
      bucket,
      storagePath,
    })),
    durationSeconds: clampVideoDuration(model, params.durationSeconds),
    resolution: params.resolution,
    aspectRatio: orientationToAspectRatio(
      effectiveOrientation(scene.orientation, series.default_orientation),
    ),
    audioMode,
  };
}

/** Create takes, hold their credits once, and queue them. Returns before any video is made. */
export async function queueTakes(params: GenerateTakeParams, userId: string): Promise<string[]> {
  const model = requireConfiguredVideoModel(params.modelId);
  await assertVideoJobsReady();
  const snapshot = await snapshotShot(params, model, userId);
  const priced = {
    modelId: model.id,
    resolution: snapshot.resolution,
    durationSeconds: snapshot.durationSeconds,
  };
  const estimateCredits = estimateVideoCredits(priced);
  const takeCount = Math.min(5, Math.max(1, Math.round(params.takeCount ?? 1)));
  const takeIds: string[] = [];
  await assertWithinLimits({
    userId,
    episodeId: params.episodeId,
    addUsd: estimateVideoUsd(priced) * takeCount,
  });

  for (let i = 0; i < takeCount; i++) {
    const take = await createTake({
      sceneId: params.sceneId,
      mediaType: "video",
      model: model.id,
      resolution: snapshot.resolution,
      durationSeconds: snapshot.durationSeconds,
      status: "pending",
    });
    let jobId: string | null = null;
    let reservationId: string | null = null;
    try {
      const job = await insertVideoJob({
        kind: "take",
        take_id: take.id,
        user_id: userId,
        provider: model.provider,
        model: model.id,
        params: snapshot,
        estimate_credits: estimateCredits,
        estimate_usd: estimateVideoUsd(priced),
      });
      jobId = job.id;
      reservationId = await reserveCreditsChecked(
        userId,
        estimateCredits,
        takeCreditReference(take.id),
        { model: model.id },
      );
      const queued = await videoJobStore.transition(job.id, "reserving", {
        state: "queued",
        reservation_id: reservationId,
        // Waits for the last frame of the shot before.
        ...(snapshot.follows ? { available_at: HELD_UNTIL } : {}),
      });
      if (!queued) throw new Error("This take was cancelled before it started.");
      takeIds.push(take.id);
    } catch (error) {
      if (reservationId) await releaseReservation(reservationId).catch(() => undefined);
      const message = error instanceof Error ? error.message : "Could not queue this take.";
      if (jobId) {
        await videoJobStore
          .transition(jobId, "reserving", { state: "failed", last_error: message })
          .catch(() => undefined);
      }
      await markTakeFailed(take.id, message).catch(() => undefined);
      // Takes already queued keep running; only report an error if none were.
      if (takeIds.length === 0) throw error;
      break;
    }
  }

  return takeIds;
}
