"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { getActiveUserId } from "@/lib/auth/getUser";
import { formatActionError } from "@/lib/credits/action-result";
import { assertSufficientCredits } from "@/lib/credits/meter";
import { estimateVideoCredits } from "@/lib/credits/pricing";
import { queueTakes, requireConfiguredVideoModel } from "@/lib/ai/generation/run";
import {
  clampVideoDuration,
  getVideoModel,
  resolveSceneVideoModel,
  resolveVideoResolution,
} from "@/lib/ai/video/catalog";
import { runVideoJobs } from "@/lib/video-jobs";
import { assertVideoJobsReady } from "@/lib/video-jobs/store";
import {
  type GenerationQualityMode,
  type SeedanceAudioMode,
} from "@/lib/ai/video/seedance-constants";
import { clearFailedTakesWithCleanup } from "@/lib/db/delete";
import { getScene, updateScene } from "@/lib/db/scenes";
import { chooseTake } from "@/lib/episode-runs/advance";
import { getTake, listTakesByScene, setTakeStarred, verifyTakeOwnership } from "@/lib/db/takes";
import { reconcileStuckTake } from "@/lib/ai/generation/take-reconcile";
import { getSignedUrl } from "@/lib/storage/signed-url";
import { verifyStorageObjectAccess } from "@/lib/storage/verify-access";
import { resolveAssetUrl } from "@/lib/storage/resolve-urls";
import { normalizeShotIntent } from "@/lib/production/prompts";
import { checkRateLimit } from "@/lib/rate-limit";
import { parseUuid } from "@/lib/validation/uuid";
import { headers } from "next/headers";

export async function listTakesAction(sceneId: string) {
  try {
    parseUuid(sceneId, "sceneId");
    const { verifySceneOwnership } = await import("@/lib/db/scenes");
    await verifySceneOwnership(sceneId);
    const takes = await listTakesByScene(sceneId);
    const enriched = await Promise.all(
      takes.map(async (take) => ({
        id: take.id,
        take_number: take.take_number,
        media_type: take.media_type,
        model: take.model,
        resolution: take.resolution,
        duration_seconds: take.duration_seconds,
        starred: take.starred,
        status: take.status,
        error_message: take.error_message,
        assetUrl: await resolveAssetUrl(take.assets),
        has_audio: take.has_audio ?? false,
      })),
    );
    return { takes: enriched };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to load takes." };
  }
}

export async function generateTakesAction(input: {
  sceneId: string;
  seriesId: string;
  episodeId: string;
  quality: GenerationQualityMode;
  /** Defaults to the model saved on the shot, then the studio default. */
  modelId?: string;
  durationSeconds?: number;
  takeCount?: number;
  shotIntentOverride?: string | null;
  audioModeOverride?: SeedanceAudioMode;
}) {
  try {
    const userId = await getActiveUserId();
    parseUuid(input.sceneId, "sceneId");
    parseUuid(input.seriesId, "seriesId");
    parseUuid(input.episodeId, "episodeId");

    const headerStore = await headers();
    const ip =
      headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      headerStore.get("x-real-ip")?.trim() ||
      "unknown";
    const limit = checkRateLimit(`generate:${userId}:${ip}`, 20, 60_000);
    if (!limit.ok) {
      return { error: "Too many generation requests. Wait a moment and try again." };
    }

    const { verifySceneOwnership } = await import("@/lib/db/scenes");
    await verifySceneOwnership(input.sceneId);

    const scene = await getScene(input.sceneId);
    if (!scene) {
      return { error: "Scene not found." };
    }
    if (scene.episode_id !== input.episodeId) {
      return { error: "Scene not found." };
    }

    const takeCount = Math.min(5, Math.max(1, Math.round(input.takeCount ?? 1)));
    const model = requireConfiguredVideoModel(
      input.modelId ?? resolveSceneVideoModel(scene.video_model).id,
    );
    const resolution = resolveVideoResolution(model, input.quality);
    const durationSeconds = clampVideoDuration(
      model,
      input.durationSeconds ?? scene.duration_seconds,
    );
    const shotIntent =
      input.shotIntentOverride !== undefined
        ? normalizeShotIntent(input.shotIntentOverride)
        : normalizeShotIntent(scene.shot_intent);
    const estimatePerTake = estimateVideoCredits({
      modelId: model.id,
      resolution,
      durationSeconds,
    });
    const totalEstimate = estimatePerTake * takeCount;
    await assertSufficientCredits(userId, totalEstimate);

    const scenePatch: Parameters<typeof updateScene>[1] = {};
    if (input.durationSeconds != null) {
      scenePatch.duration_seconds = durationSeconds;
    }
    if (input.shotIntentOverride !== undefined && shotIntent) {
      scenePatch.shot_intent = shotIntent.slice(0, 4000);
    }
    if (input.audioModeOverride) {
      scenePatch.audio_mode = input.audioModeOverride;
    }
    if (Object.keys(scenePatch).length > 0) {
      await updateScene(input.sceneId, scenePatch);
    }

    const takeIds = await queueTakes(
      {
        sceneId: input.sceneId,
        seriesId: input.seriesId,
        episodeId: input.episodeId,
        modelId: model.id,
        resolution,
        durationSeconds,
        audioMode: input.audioModeOverride,
        shotIntent,
        takeCount,
      },
      userId,
    );
    const path = `/series/${input.seriesId}/episodes/${input.episodeId}`;
    after(() => runVideoJobs());

    revalidatePath(path);
    return { takeIds, status: "pending" as const, estimatedCredits: estimatePerTake * takeIds.length };
  } catch (error) {
    return formatActionError(error, "Generation failed to start.");
  }
}

/** Remember which video model this shot uses, for single and whole-episode runs. */
export async function setSceneVideoModelAction(input: {
  sceneId: string;
  seriesId: string;
  episodeId: string;
  modelId: string;
}) {
  try {
    parseUuid(input.sceneId, "sceneId");
    parseUuid(input.seriesId, "seriesId");
    parseUuid(input.episodeId, "episodeId");
    if (!getVideoModel(input.modelId)) return { error: "Unknown video model." };
    const { verifySceneOwnership } = await import("@/lib/db/scenes");
    await verifySceneOwnership(input.sceneId);
    await assertVideoJobsReady();
    await updateScene(input.sceneId, { video_model: input.modelId });
    revalidatePath(`/series/${input.seriesId}/episodes/${input.episodeId}`);
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not save the video model." };
  }
}

export async function clearFailedTakesAction(
  sceneId: string,
  seriesId: string,
  episodeId: string,
) {
  try {
    parseUuid(sceneId, "sceneId");
    parseUuid(seriesId, "seriesId");
    parseUuid(episodeId, "episodeId");
    const { verifySceneOwnership } = await import("@/lib/db/scenes");
    await verifySceneOwnership(sceneId);
    const deleted = await clearFailedTakesWithCleanup(sceneId, episodeId);
    revalidatePath(`/series/${seriesId}/episodes/${episodeId}`);
    return { deleted };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to clear failed takes." };
  }
}

export async function starTakeAction(
  takeId: string,
  starred: boolean,
  seriesId: string,
  episodeId: string,
) {
  try {
    parseUuid(takeId, "takeId");
    parseUuid(seriesId, "seriesId");
    parseUuid(episodeId, "episodeId");
    await verifyTakeOwnership(takeId, episodeId);
    const take = await getTake(takeId);
    if (!take) return { error: "That clip no longer exists." };
    // One clip per shot, so replacing a clip never puts both in the film.
    if (starred) await chooseTake(take.scene_id, takeId);
    else await setTakeStarred(takeId, false);
    revalidatePath(`/series/${seriesId}/episodes/${episodeId}`);
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to update take." };
  }
}

export async function getTakeDownloadUrlAction(assetBucket: string, assetPath: string) {
  try {
    if (!["assets", "references", "audio"].includes(assetBucket)) {
      return { error: "Invalid bucket." };
    }
    if (!assetPath?.trim() || assetPath.length > 1024) {
      return { error: "Invalid asset path." };
    }
    await verifyStorageObjectAccess(assetBucket, assetPath);
    const url = await getSignedUrl(assetBucket, assetPath);
    return { url };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to get download URL." };
  }
}

export async function reconcileTakeAction(
  takeId: string,
  episodeId: string,
  seriesId: string,
) {
  try {
    const userId = await getActiveUserId();
    parseUuid(takeId, "takeId");
    parseUuid(episodeId, "episodeId");
    parseUuid(seriesId, "seriesId");

    const headerStore = await headers();
    const ip =
      headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      headerStore.get("x-real-ip")?.trim() ||
      "unknown";
    const limit = checkRateLimit(`reconcile:${userId}:${ip}`, 10, 60_000);
    if (!limit.ok) {
      return { error: "Too many reconcile requests. Wait a moment and try again." };
    }

    await verifyTakeOwnership(takeId, episodeId);
    const outcome = await reconcileStuckTake(takeId, {
      waitForCompletion: true,
      revalidatePath: `/series/${seriesId}/episodes/${episodeId}`,
    });
    revalidatePath(`/series/${seriesId}/episodes/${episodeId}`);
    return { outcome };
  } catch (error) {
    const { isTakeProviderSchemaError, logTakeProviderSchemaWarning } = await import(
      "@/lib/db/takes"
    );
    if (isTakeProviderSchemaError(error)) {
      logTakeProviderSchemaWarning("reconcileTakeAction skipped");
      return {
        error:
          "Take reconciliation unavailable until migration 017_take_provider_request.sql is applied.",
      };
    }
    return { error: error instanceof Error ? error.message : "Reconcile failed." };
  }
}
