import "server-only";

import { isMissingTable } from "@/lib/credits/limits";
import type { FilmFinishPlan, SoundRole } from "@/lib/film/sound-plan";
import { createAdminClient } from "@/lib/supabase/admin";

export const SERIES_BUILDER_SETUP_MESSAGE =
  "This needs a database update first. Run supabase/migrations/029_series_builder.sql in the Supabase SQL Editor.";

export type FilmTrack = {
  jobId: string;
  role: SoundRole;
  startSeconds: number;
  seconds: number;
  path: string;
};

export type FilmFinish = {
  export_id: string;
  episode_id: string;
  user_id: string;
  status: "new" | "sound" | "mixing" | "done" | "failed";
  raw_bucket: string;
  raw_path: string;
  raw_asset_id: string;
  plan: FilmFinishPlan;
  tracks: FilmTrack[];
  attempts: number;
  note: string | null;
  claimed_at: string | null;
  created_at: string;
};

/** Call before any paid work, so a missing migration can never cost money. */
export async function assertSeriesBuilderReady(): Promise<void> {
  const db = createAdminClient();
  const results = await Promise.all([
    db.from("film_finishes").select("export_id").limit(1),
    db.from("clip_checks").select("take_id").limit(1),
    db.from("series").select("bible").limit(1),
    db.from("episode_runs").select("remake_usd").limit(1),
  ]);
  const error = results.find((result) => result.error)?.error;
  if (!error) return;
  const missing = isMissingTable(error) || error.code === "42703";
  throw new Error(missing ? SERIES_BUILDER_SETUP_MESSAGE : error.message);
}

/** Safe to call twice for one film. False means it can't be finished, so publish it as it is. */
export async function queueFinish(input: {
  exportId: string;
  episodeId: string;
  userId: string;
  rawAssetId: string;
  rawPath: string;
  rawBucket?: string;
  plan: FilmFinishPlan;
}): Promise<boolean> {
  const { error } = await createAdminClient()
    .from("film_finishes")
    .upsert(
      {
        export_id: input.exportId,
        episode_id: input.episodeId,
        user_id: input.userId,
        raw_bucket: input.rawBucket ?? "assets",
        raw_path: input.rawPath,
        raw_asset_id: input.rawAssetId,
        plan: input.plan,
      },
      { onConflict: "export_id", ignoreDuplicates: true },
    );
  if (!error) return true;
  if (isMissingTable(error)) return false;
  throw new Error(error.message);
}

export async function getFinish(exportId: string): Promise<FilmFinish | null> {
  const { data, error } = await createAdminClient()
    .from("film_finishes")
    .select("*")
    .eq("export_id", exportId)
    .maybeSingle();
  if (error && !isMissingTable(error)) throw new Error(error.message);
  return (data as FilmFinish | null) ?? null;
}

/** The newest finished episode whose tracks can be used again. */
export async function lastFinish(episodeId: string): Promise<FilmFinish | null> {
  const { data, error } = await createAdminClient()
    .from("film_finishes")
    .select("*")
    .eq("episode_id", episodeId)
    .eq("status", "done")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error && !isMissingTable(error)) throw new Error(error.message);
  return (data as FilmFinish | null) ?? null;
}
