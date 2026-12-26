import "server-only";

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { TakeJobParams } from "@/lib/ai/video/providers/types";
import { buildGeneratedAssetPath } from "@/lib/db/assets";
import type { EpisodeRun } from "@/lib/episode-runs/decide";
import { ffmpeg, withTempFolder } from "@/lib/film/ffmpeg";
import { HELD_UNTIL, lastFrameArgs, linkStep, type FollowsShot } from "@/lib/production/blocking";
import { createAdminClient } from "@/lib/supabase/admin";
import type { VideoJob } from "@/lib/video-jobs/engine";
import { failJob } from "@/lib/video-jobs/settle";
import { takeIdsWithVideoJobs, videoJobStore } from "@/lib/video-jobs/store";

const MAX_TRIES = 3;

/** Save the last frame of a finished clip, next to the clips of the shot that needs it. */
async function saveLastFrame(takeId: string, userId: string, sceneId: string) {
  const db = createAdminClient();
  const { data: take, error } = await db
    .from("takes")
    .select("assets:asset_id(bucket, storage_path)")
    .eq("id", takeId)
    .single();
  if (error) throw new Error(error.message);
  const clip = take.assets as unknown as { bucket: string; storage_path: string } | null;
  if (!clip) throw new Error("The clip before has no file.");
  const { data: video } = await db.storage.from(clip.bucket).download(clip.storage_path);
  if (!video) throw new Error("The clip before is missing from storage.");
  const picture = await withTempFolder(async (folder) => {
    const file = path.join(folder, "clip.mp4");
    const output = path.join(folder, "last.jpg");
    await writeFile(file, Buffer.from(await video.arrayBuffer()));
    await ffmpeg(lastFrameArgs(file, output));
    return readFile(output);
  });
  const storagePath = buildGeneratedAssetPath(userId, sceneId, "jpg");
  const { error: saveError } = await db.storage
    .from(clip.bucket)
    .upload(storagePath, picture, { contentType: "image/jpeg" });
  if (saveError) throw new Error(saveError.message);
  return { bucket: clip.bucket, storagePath };
}

async function setFollows(job: VideoJob, follows: FollowsShot, release: boolean): Promise<void> {
  const { error } = await createAdminClient()
    .from("video_jobs")
    .update({
      params: { ...(job.params as TakeJobParams), follows },
      ...(release ? { available_at: new Date().toISOString() } : {}),
    })
    .eq("id", job.id)
    .eq("state", "queued")
    .eq("available_at", HELD_UNTIL);
  if (error) throw new Error(error.message);
}

/** The shot before could not be made. Filming this one now would pay for a clip that can't match. */
async function stop(job: VideoJob): Promise<void> {
  const message = "The shot before it could not be made, so this one was not filmed. Your credits were returned.";
  const claimed = await videoJobStore.transition(job.id, "queued", {
    state: "finalizing",
    claimed_at: new Date().toISOString(),
    last_error: message,
  });
  if (!claimed) return;
  await failJob(job, message);
  await videoJobStore.transition(job.id, "finalizing", { state: "failed", last_error: message });
}

async function linkOne(job: VideoJob, run: Pick<EpisodeRun, "items"> | undefined): Promise<void> {
  const { follows, sceneId } = job.params as TakeJobParams;
  if (!follows) return setFollows(job, { sceneId }, true);
  const { data: takes, error } = await createAdminClient()
    .from("takes")
    .select("id, status, starred, take_number")
    .eq("scene_id", follows.sceneId)
    .eq("media_type", "video");
  if (error) throw new Error(error.message);
  const clips = takes ?? [];
  const pending = clips.filter((take) => take.status === "pending").map((take) => take.id as string);
  const step = linkStep(
    run?.items.find((item) => item.sceneId === follows.sceneId),
    clips,
    await takeIdsWithVideoJobs(pending),
  );
  if (step.do === "wait") return;
  if (step.do === "stop") return stop(job);
  if (step.do === "alone") return setFollows(job, follows, true);
  try {
    await setFollows(job, { ...follows, frame: await saveLastFrame(step.takeId, job.user_id, sceneId) }, true);
  } catch (failure) {
    // A missing picture never blocks an episode: the written blocking still goes with the shot.
    const tries = (follows.tries ?? 0) + 1;
    console.error("[film] last frame failed", { jobId: job.id, tries, error: String(failure) });
    await setFollows(job, { ...follows, tries }, tries >= MAX_TRIES);
  }
}

/** Let waiting shots go once the shot before them is final. Called every minute by /api/cron/film. */
export async function linkShots(deadline: number): Promise<void> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("video_jobs")
    .select("*")
    .eq("state", "queued")
    .eq("available_at", HELD_UNTIL)
    .order("created_at", { ascending: true })
    .limit(100);
  if (error) throw new Error(error.message);
  const jobs = (data ?? []) as VideoJob[];
  if (!jobs.length) return;
  const { data: runs, error: runError } = await db.from("episode_runs").select("items").eq("status", "making");
  if (runError) throw new Error(runError.message);
  for (const job of jobs) {
    if (Date.now() > deadline) return;
    const run = ((runs ?? []) as Pick<EpisodeRun, "items">[]).find(({ items }) =>
      items.some((item) => item.sceneId === (job.params as TakeJobParams).sceneId),
    );
    await linkOne(job, run).catch((failure) =>
      console.error("[film] shot could not be linked", { jobId: job.id, error: String(failure) }),
    );
  }
}
