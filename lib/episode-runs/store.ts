import "server-only";

import { EPISODE_RUNS_SETUP_MESSAGE, isMissingTable } from "@/lib/credits/limits";
import type { EpisodeRun } from "@/lib/episode-runs/decide";
import { createAdminClient } from "@/lib/supabase/admin";

const TABLE = "episode_runs";
type DbError = { message: string; code?: string };

function check(error: DbError | null): void {
  if (error) throw new Error(isMissingTable(error) ? EPISODE_RUNS_SETUP_MESSAGE : error.message);
}

export async function assertEpisodeRunsReady(): Promise<void> {
  const { error } = await createAdminClient().from(TABLE).select("id").limit(1);
  check(error);
}

export async function getLatestRun(episodeId: string): Promise<EpisodeRun | null> {
  const { data, error } = await createAdminClient()
    .from(TABLE)
    .select("*")
    .eq("episode_id", episodeId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error && isMissingTable(error)) return null;
  check(error);
  return data as EpisodeRun | null;
}

/** Starts locked, so the scheduled job waits until every clip is queued. */
export async function insertRun(
  run: Pick<EpisodeRun, "episode_id" | "series_id" | "user_id" | "items" | "estimate_usd" | "remake_usd">,
): Promise<EpisodeRun> {
  const { data, error } = await createAdminClient()
    .from(TABLE)
    .insert({ ...run, locked_until: new Date(Date.now() + 6 * 60_000).toISOString() })
    .select()
    .single();
  if (error?.code === "23505") throw new Error("This episode is already being made.");
  check(error);
  return data as EpisodeRun;
}

export async function updateRun(
  id: string,
  patch: Partial<Pick<EpisodeRun, "status" | "items" | "export_id" | "message">> & {
    locked_until?: string;
  },
): Promise<void> {
  const { error } = await createAdminClient().from(TABLE).update(patch).eq("id", id);
  check(error);
}

/** Active runs nobody else is working on. */
export async function claimActiveRuns(lockMs: number): Promise<EpisodeRun[]> {
  const now = new Date();
  const { data, error } = await createAdminClient()
    .from(TABLE)
    .update({ locked_until: new Date(now.getTime() + lockMs).toISOString() })
    .in("status", ["making", "joining"])
    .lt("locked_until", now.toISOString())
    .select("*");
  if (error && isMissingTable(error)) return [];
  check(error);
  return (data ?? []) as EpisodeRun[];
}
