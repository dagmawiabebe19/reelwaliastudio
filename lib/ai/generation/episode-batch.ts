import "server-only";

import { estimateVideoCredits } from "@/lib/credits/pricing";
import {
  clampVideoDuration,
  estimateVideoUsd,
  resolveSceneVideoModel,
  resolveVideoResolution,
} from "@/lib/ai/video/catalog";
import {
  normalizeSeedanceAudioMode,
  type GenerationQualityMode,
} from "@/lib/ai/video/seedance-constants";
import { normalizeShotIntent } from "@/lib/production/prompts";
import { assessSegmentLock } from "@/lib/production/reference-readiness";
import { validateVideoReferences } from "@/lib/ai/generation/video-source";
import { requireConfiguredVideoModel, type GenerateTakeParams } from "@/lib/ai/generation/run";
import { getScene } from "@/lib/db/scenes";
import { listTakesByScene } from "@/lib/db/takes";

export type EpisodeBatchSegmentStatus =
  | "ready"
  | "skipped_not_locked"
  | "skipped_references"
  | "skipped_pending_take"
  | "skipped_model"
  | "skipped_no_scenes";

export type EpisodeBatchSegmentPlan = {
  sceneId: string;
  title: string;
  status: "ready";
  estimateCredits: number;
  estimateUsd: number;
  params: GenerateTakeParams;
};

export type EpisodeBatchSkippedSegment = {
  sceneId: string;
  title: string;
  status: Exclude<EpisodeBatchSegmentStatus, "ready">;
  reason: string;
};

export type EpisodeBatchPlan = {
  ready: EpisodeBatchSegmentPlan[];
  skipped: EpisodeBatchSkippedSegment[];
  totalEstimate: number;
  totalUsd: number;
  lockedCount: number;
  segmentCount: number;
};

function sceneQualityMode(
  scene: { generation_tier?: string | null },
  fallback: GenerationQualityMode,
): GenerationQualityMode {
  if (scene.generation_tier === "standard") return "final";
  if (scene.generation_tier === "fast") return "draft";
  return fallback;
}

export async function planEpisodeBatchGeneration(input: {
  seriesId: string;
  episodeId: string;
  quality: GenerationQualityMode;
  sceneIds?: string[];
  /** Use `quality` even for shots saved as quick drafts. */
  forceQuality?: boolean;
  /** For callers that already know which pending takes are really running. */
  ignorePendingTakes?: boolean;
}): Promise<EpisodeBatchPlan> {
  const { listScenesByEpisode } = await import("@/lib/db/scenes");
  const scenes = await listScenesByEpisode(input.episodeId);
  const filtered = input.sceneIds?.length
    ? scenes.filter((scene) => input.sceneIds!.includes(scene.id))
    : scenes;

  const ready: EpisodeBatchSegmentPlan[] = [];
  const skipped: EpisodeBatchSkippedSegment[] = [];

  if (filtered.length === 0) {
    return {
      ready,
      skipped,
      totalEstimate: 0,
      totalUsd: 0,
      lockedCount: 0,
      segmentCount: 0,
    };
  }

  for (const scene of filtered) {
    const lock = await assessSegmentLock({
      sceneId: scene.id,
      seriesId: input.seriesId,
      episodeId: input.episodeId,
    });

    if (!lock.fully_locked) {
      skipped.push({
        sceneId: scene.id,
        title: scene.title,
        status: "skipped_not_locked",
        reason:
          lock.missing.length > 0
            ? lock.missing.join("; ")
            : "References are not fully locked for this segment.",
      });
      continue;
    }

    const referenceCheck = await validateVideoReferences(scene.id, {
      seriesId: input.seriesId,
      episodeId: input.episodeId,
    });
    if (!referenceCheck.ok) {
      skipped.push({
        sceneId: scene.id,
        title: scene.title,
        status: "skipped_references",
        reason: referenceCheck.error,
      });
      continue;
    }

    const takes = input.ignorePendingTakes ? [] : await listTakesByScene(scene.id);
    if (takes.some((take) => take.status === "pending")) {
      skipped.push({
        sceneId: scene.id,
        title: scene.title,
        status: "skipped_pending_take",
        reason: "A take is already generating for this segment.",
      });
      continue;
    }

    const model = resolveSceneVideoModel(scene.video_model);
    try {
      requireConfiguredVideoModel(model.id);
    } catch (error) {
      skipped.push({
        sceneId: scene.id,
        title: scene.title,
        status: "skipped_model",
        reason: error instanceof Error ? error.message : "Video model is not set up.",
      });
      continue;
    }
    const resolution = resolveVideoResolution(
      model,
      input.forceQuality ? input.quality : sceneQualityMode(scene, input.quality),
    );
    const durationSeconds = clampVideoDuration(model, scene.duration_seconds);
    const shotIntent = normalizeShotIntent(scene.shot_intent);
    const audioMode =
      normalizeSeedanceAudioMode(scene.audio_mode) ?? ("ambient" as const);

    const priced = { modelId: model.id, resolution, durationSeconds };

    ready.push({
      sceneId: scene.id,
      title: scene.title,
      status: "ready",
      estimateCredits: estimateVideoCredits(priced),
      estimateUsd: estimateVideoUsd(priced),
      params: {
        sceneId: scene.id,
        seriesId: input.seriesId,
        episodeId: input.episodeId,
        modelId: model.id,
        resolution,
        durationSeconds,
        audioMode,
        shotIntent,
        takeCount: 1,
      },
    });
  }

  const totalEstimate = ready.reduce((sum, segment) => sum + segment.estimateCredits, 0);

  return {
    ready,
    skipped,
    totalEstimate,
    totalUsd: ready.reduce((sum, segment) => sum + segment.estimateUsd, 0),
    lockedCount: ready.length,
    segmentCount: filtered.length,
  };
}

export async function assertEpisodeBatchScene(input: {
  sceneId: string;
  episodeId: string;
  seriesId: string;
}): Promise<{ scene: NonNullable<Awaited<ReturnType<typeof getScene>>> } | { error: string }> {
  const scene = await getScene(input.sceneId);
  if (!scene || scene.episode_id !== input.episodeId) {
    return { error: "Scene not found." };
  }
  return { scene };
}
