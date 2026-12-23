import "server-only";

import { estimateVideoCredits } from "@/lib/credits/pricing";
import { commitReservation, releaseReservation } from "@/lib/credits/mutations";
import { findOpenReservationByReference } from "@/lib/credits/reservations";
import { estimateVideoUsd } from "@/lib/ai/video/catalog";
import type { ExportJobParams, TakeJobParams } from "@/lib/ai/video/providers/types";
import { buildGeneratedAssetPath, createAsset } from "@/lib/db/assets";
import { getTake, markTakeFailed, markTakeReady } from "@/lib/db/takes";
import { findExportProblem, probeMp4, type Mp4Info } from "@/lib/media/mp4-probe";
import type { SoundJobParams } from "@/lib/film/sound-plan";
import { queueFinish } from "@/lib/film/store";
import { createAdminClient } from "@/lib/supabase/admin";
import { UnusableResultError, type VideoJob } from "@/lib/video-jobs/engine";

const BUCKET = "assets";

/**
 * Ledger reference for a shot, whichever model made it. The "seedance:" prefix is
 * historical: reports, sweeps and audits already match on it.
 */
export function takeCreditReference(takeId: string): string {
  return `seedance:take:${takeId}`;
}

async function openReservationId(job: VideoJob): Promise<string | null> {
  if (job.reservation_id) return job.reservation_id;
  if (job.kind !== "take" || !job.take_id) return null;
  const open = await findOpenReservationByReference(takeCreditReference(job.take_id));
  return open?.reservationId ?? null;
}

async function download(url: string): Promise<{ buffer: Buffer; info: Mp4Info }> {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Could not download the finished video (${response.status}).`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length) throw new Error("The finished video was empty.");
  return { buffer, info: probeMp4(buffer) };
}

/** Same path every time for a job, so a second run after a crash reuses the first copy. */
async function storeVideo(
  job: VideoJob,
  folderId: string,
  video: { buffer: Buffer; info: Mp4Info },
  prompt: string,
): Promise<string> {
  const db = createAdminClient();
  const storagePath = buildGeneratedAssetPath(job.user_id, folderId, "mp4", job.id);
  const { error } = await db.storage
    .from(BUCKET)
    .upload(storagePath, video.buffer, { contentType: "video/mp4", upsert: true });
  if (error) throw new Error(`Could not save the video: ${error.message}`);

  const { data: existing } = await db
    .from("assets")
    .select("id")
    .eq("bucket", BUCKET)
    .eq("storage_path", storagePath)
    .limit(1)
    .maybeSingle();
  if (existing) return existing.id as string;

  const asset = await createAsset(
    {
      bucket: BUCKET,
      storagePath,
      mediaType: "video",
      width: video.info.width,
      height: video.info.height,
      durationMs:
        video.info.durationSeconds === null ? null : Math.round(video.info.durationSeconds * 1000),
      source: "generated",
      model: job.model,
      prompt,
    },
    { db, ownerId: job.user_id },
  );
  return asset.id;
}

async function takeExists(job: VideoJob): Promise<boolean> {
  return Boolean(job.take_id && (await getTake(job.take_id, createAdminClient())));
}

async function completeTake(job: VideoJob, videoUrl: string): Promise<{ actualUsd: number }> {
  const params = job.params as TakeJobParams;
  const video = await download(videoUrl);
  const seconds = video.info.durationSeconds ?? params.durationSeconds;
  // Encoders add a few frames (5.04s for a 5s clip). Don't bill those as an extra second.
  const billedSeconds =
    Math.abs(seconds - params.durationSeconds) < 0.5 ? params.durationSeconds : seconds;
  const priced = {
    modelId: job.model,
    resolution: params.resolution,
    durationSeconds: billedSeconds,
  };

  const wanted = await takeExists(job);
  const assetId = wanted ? await storeVideo(job, params.sceneId, video, params.prompt) : null;

  // Charge before showing the take: if the server dies in between, the next run finishes it.
  const reservation = await openReservationId(job);
  // Never more than the amount approved up front, even if the clip came back longer.
  if (reservation) {
    await commitReservation(
      reservation,
      Math.min(estimateVideoCredits(priced), job.estimate_credits),
    );
  }

  if (wanted && assetId) {
    await markTakeReady(
      job.take_id!,
      assetId,
      {
        duration_seconds: seconds,
        has_audio: video.info.hasVideo ? video.info.hasAudio : params.audioMode !== "off",
      },
      createAdminClient(),
    );
  }
  return { actualUsd: estimateVideoUsd(priced) };
}

async function updateExport(id: string, patch: Record<string, unknown>): Promise<void> {
  const { error } = await createAdminClient().from("episode_exports").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

async function completeExport(job: VideoJob, videoUrl: string): Promise<{ actualUsd: number }> {
  const params = job.params as ExportJobParams;
  const video = await download(videoUrl);
  const problem = findExportProblem(video.info, params);
  if (problem) throw new UnusableResultError(problem);
  if (job.export_id) {
    const assetId = await storeVideo(
      job,
      params.episodeId,
      video,
      `Film for episode ${params.episodeTitle}`,
    );
    // With a finish plan the film stays "pending" until the score and mix are done.
    if (params.finish) {
      const queued = await queueFinish({
        exportId: job.export_id,
        episodeId: params.episodeId,
        userId: job.user_id,
        rawAssetId: assetId,
        rawPath: buildGeneratedAssetPath(job.user_id, params.episodeId, "mp4", job.id),
        plan: params.finish,
      });
      if (queued) return { actualUsd: Number(job.estimate_usd) };
    }
    await updateExport(job.export_id, { status: "ready", asset_id: assetId, error_message: null });
  }
  return { actualUsd: Number(job.estimate_usd) };
}

/** Where a finished track is kept. Known before the job starts, so the mix can find it. */
export function soundPath(userId: string, episodeId: string, jobId: string): string {
  return buildGeneratedAssetPath(userId, episodeId, "mp3", jobId);
}

async function completeSound(job: VideoJob, url: string): Promise<{ actualUsd: number }> {
  const params = job.params as SoundJobParams;
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Could not download the finished sound (${response.status}).`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length < 1000) throw new UnusableResultError("The finished sound was empty.");
  const { error } = await createAdminClient()
    .storage.from(BUCKET)
    .upload(soundPath(job.user_id, params.episodeId, job.id), buffer, {
      contentType: "audio/mpeg",
      upsert: true,
    });
  if (error) throw new Error(`Could not save the sound: ${error.message}`);
  if (job.reservation_id) await commitReservation(job.reservation_id, job.estimate_credits);
  return { actualUsd: Number(job.estimate_usd) };
}

export async function completeJob(job: VideoJob, videoUrl: string) {
  if (job.kind === "sound") return completeSound(job, videoUrl);
  return job.kind === "take" ? completeTake(job, videoUrl) : completeExport(job, videoUrl);
}

export async function failJob(job: VideoJob, message: string): Promise<void> {
  const reservation = await openReservationId(job);
  if (reservation) await releaseReservation(reservation);
  if (job.kind === "take") {
    if (await takeExists(job)) await markTakeFailed(job.take_id!, message, createAdminClient());
  } else if (job.export_id) {
    await updateExport(job.export_id, { status: "failed", error_message: message });
  }
}

export async function jobStillWanted(job: VideoJob): Promise<boolean> {
  if (job.kind === "sound") return true;
  return job.kind === "take" ? takeExists(job) : Boolean(job.export_id);
}

