import "server-only";

import {
  createFalMergeProvider,
  createFalProvider,
  createFalSoundProvider,
} from "@/lib/ai/video/providers/fal";
import { createHappyWanProvider } from "@/lib/ai/video/providers/happywan";
import type { VideoProvider } from "@/lib/ai/video/providers/types";
import { advanceEpisodeRuns } from "@/lib/episode-runs/advance";
import { uploadSeedanceSourceImage } from "@/lib/ai/video/seedance-api";
import { createAdminClient } from "@/lib/supabase/admin";
import { createEngine, type JobProvider, type VideoJob } from "@/lib/video-jobs/engine";
import { completeJob, failJob, jobStillWanted } from "@/lib/video-jobs/settle";
import { videoJobStore } from "@/lib/video-jobs/store";

/** Long enough for a job that waits in the provider's own queue. */
const PROVIDER_URL_SECONDS = 24 * 60 * 60;

async function signUrl(ref: { bucket: string; storagePath: string }): Promise<string> {
  const { data, error } = await createAdminClient()
    .storage.from(ref.bucket)
    .createSignedUrl(ref.storagePath, PROVIDER_URL_SECONDS);
  if (error || !data?.signedUrl) throw new Error("A reference file is missing from storage.");
  return data.signedUrl;
}

async function uploadImage(ref: { bucket: string; storagePath: string }): Promise<string> {
  const { data, error } = await createAdminClient().storage.from(ref.bucket).download(ref.storagePath);
  if (error || !data) throw new Error("A reference image is missing from storage.");
  return uploadSeedanceSourceImage(
    Buffer.from(await data.arrayBuffer()),
    data.type || "image/png",
  );
}

/** Webhooks only speed things up; the scheduled check finishes jobs without them. */
function webhookUrl(): string | null {
  const configured = process.env.FAL_WEBHOOK_BASE_URL?.trim();
  const production =
    process.env.VERCEL_ENV === "production" ? process.env.VERCEL_PROJECT_PRODUCTION_URL : undefined;
  const base = configured || (production ? `https://${production}` : null);
  if (!base) return null;
  return new URL("/api/webhooks/fal", base).toString();
}

const falDeps = { uploadImage, signUrl, webhookUrl };
const providers: Record<JobProvider, VideoProvider> = {
  happywan: createHappyWanProvider({ signUrl }),
  fal: createFalProvider(falDeps),
  "fal-merge": createFalMergeProvider(falDeps),
  "fal-sound": createFalSoundProvider(falDeps),
};

function limitFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

const engine = createEngine({
  store: videoJobStore,
  provider: (id) => providers[id],
  maxActive: (id) =>
    id === "happywan"
      ? limitFromEnv("HAPPYWAN_MAX_CONCURRENT", 5)
      : id === "fal"
        ? limitFromEnv("FAL_MAX_CONCURRENT", 4)
        : 2,
  complete: completeJob,
  fail: failJob,
  stillWanted: jobStillWanted,
});

export async function runVideoJobs(options?: { budgetMs?: number }): Promise<void> {
  await engine.run(options);
  await advanceEpisodeRuns();
}

let lastPageRun = 0;
/** For open pages that poll every few seconds. */
export async function runVideoJobsFromPage(): Promise<void> {
  if (Date.now() - lastPageRun < 10_000) return;
  lastPageRun = Date.now();
  await engine.run({ budgetMs: 45_000 });
  await advanceEpisodeRuns();
}

export async function checkVideoJob(job: VideoJob): Promise<void> {
  if (job.state === "submitted") await engine.check(job);
}
