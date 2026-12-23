import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import type { JobPatch, JobProvider, JobState, JobStore, VideoJob } from "@/lib/video-jobs/engine";

const TABLE = "video_jobs";

export const VIDEO_JOBS_SETUP_MESSAGE =
  "Video jobs need a database update first. Run supabase/migrations/027_video_jobs.sql in the Supabase SQL Editor.";

type DbError = { message: string; code?: string };

export function isMissingVideoJobsSchema(error: DbError): boolean {
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /(video_jobs|video_model).*(schema cache|does not exist)/i.test(error.message)
  );
}

function check(error: DbError | null): void {
  if (!error) return;
  throw new Error(isMissingVideoJobsSchema(error) ? VIDEO_JOBS_SETUP_MESSAGE : error.message);
}

/** Call before any paid work, so a missing migration can never cost money. */
export async function assertVideoJobsReady(): Promise<void> {
  const { error } = await createAdminClient().from(TABLE).select("id").limit(1);
  check(error);
}

export async function insertVideoJob(
  job: Pick<VideoJob, "kind" | "user_id" | "provider" | "model" | "params"> &
    Partial<
      Pick<VideoJob, "id" | "take_id" | "export_id" | "state" | "estimate_credits" | "estimate_usd">
    >,
): Promise<VideoJob> {
  const { data, error } = await createAdminClient().from(TABLE).insert(job).select().single();
  check(error);
  return data as VideoJob;
}

export async function findVideoJob(
  column: "id" | "take_id" | "export_id" | "provider_job_id",
  value: string,
): Promise<VideoJob | null> {
  const { data, error } = await createAdminClient()
    .from(TABLE)
    .select("*")
    .eq(column, value)
    .maybeSingle();
  if (error && isMissingVideoJobsSchema(error)) return null;
  check(error);
  return data as VideoJob | null;
}

/** Which of these takes are owned by the job queue (so older recovery code leaves them alone). */
export async function takeIdsWithVideoJobs(takeIds: string[]): Promise<Set<string>> {
  if (!takeIds.length) return new Set();
  const { data, error } = await createAdminClient()
    .from(TABLE)
    .select("take_id")
    .in("take_id", takeIds);
  if (error && isMissingVideoJobsSchema(error)) return new Set();
  check(error);
  return new Set((data ?? []).map((row) => row.take_id as string));
}

export const videoJobStore: JobStore = {
  async claimQueued(provider: JobProvider, maxActive: number) {
    const { data, error } = await createAdminClient().rpc("claim_video_jobs", {
      p_provider: provider,
      p_max_active: maxActive,
    });
    check(error);
    return (data ?? []) as VideoJob[];
  },

  async transition(id: string, from: JobState, patch: JobPatch) {
    const { data, error } = await createAdminClient()
      .from(TABLE)
      .update(patch)
      .eq("id", id)
      .eq("state", from)
      .select("id");
    check(error);
    return Boolean(data?.length);
  },

  async listDueForCheck(before: string) {
    const { data, error } = await createAdminClient()
      .from(TABLE)
      .select("*")
      .eq("state", "submitted")
      .or(`last_checked_at.is.null,last_checked_at.lt.${before}`)
      .order("last_checked_at", { ascending: true, nullsFirst: true })
      .limit(50);
    check(error);
    return (data ?? []) as VideoJob[];
  },

  async claimCheck(id: string, before: string, now: string) {
    const { data, error } = await createAdminClient()
      .from(TABLE)
      .update({ last_checked_at: now })
      .eq("id", id)
      .eq("state", "submitted")
      .or(`last_checked_at.is.null,last_checked_at.lt.${before}`)
      .select("id");
    check(error);
    return Boolean(data?.length);
  },

  async listStale(state: JobState, before: string) {
    // Jobs that were never claimed are judged by when they were created.
    const column = state === "reserving" || state === "queued" ? "created_at" : "claimed_at";
    const { data, error } = await createAdminClient()
      .from(TABLE)
      .select("*")
      .eq("state", state)
      .lt(column, before)
      .limit(50);
    check(error);
    return (data ?? []) as VideoJob[];
  },
};
