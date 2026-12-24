import "server-only";

import { isAdmin } from "@/lib/auth/isAdmin";
import type { PriceUnit } from "@/lib/credits/price";
import {
  CUSTOMER_LIMITS,
  DEFAULT_LIMITS,
  ledgerSpendUsd,
  limitProblem,
  type SpendLimits,
  type SpendRow,
} from "@/lib/credits/spend-math";
import { createAdminClient } from "@/lib/supabase/admin";

export const EPISODE_RUNS_SETUP_MESSAGE =
  "This needs a database update first. Run supabase/migrations/028_episode_runs.sql in the Supabase SQL Editor.";

export function isMissingTable(error: { code?: string; message: string }): boolean {
  return error.code === "42P01" || error.code === "PGRST205" || /schema cache/i.test(error.message);
}

/** Admins work in our own dollars, customers in credits. */
export async function getPriceUnit(userId: string): Promise<PriceUnit> {
  return (await isAdmin(userId, createAdminClient())) ? "usd" : "credits";
}

export async function getSpendLimits(userId: string): Promise<SpendLimits> {
  const { data, error } = await createAdminClient()
    .from("studio_limits")
    .select("per_episode_usd, per_month_usd")
    .eq("user_id", userId)
    .maybeSingle();
  // Before the migration runs, the default limits still apply.
  if (error && !isMissingTable(error)) throw new Error(error.message);
  if (!data) return (await getPriceUnit(userId)) === "usd" ? DEFAULT_LIMITS : CUSTOMER_LIMITS;
  return {
    perEpisodeUsd: Number(data.per_episode_usd),
    perMonthUsd: Number(data.per_month_usd),
  };
}

export async function saveSpendLimits(userId: string, limits: SpendLimits): Promise<void> {
  const { error } = await createAdminClient().from("studio_limits").upsert({
    user_id: userId,
    per_episode_usd: limits.perEpisodeUsd,
    per_month_usd: limits.perMonthUsd,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(isMissingTable(error) ? EPISODE_RUNS_SETUP_MESSAGE : error.message);
}

const PAGE = 1000;

/** Everything paid for this calendar month (UTC): video, pictures and AI writing. */
export async function getMonthSpendUsd(userId: string): Promise<number> {
  const now = new Date();
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const rows: SpendRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await createAdminClient()
      .from("credit_ledger")
      .select("type, amount, reservation_id, metadata")
      .eq("user_id", userId)
      .in("type", ["reservation", "commit", "refund"])
      .gte("created_at", since)
      .order("created_at")
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not check this month's spending: ${error.message}`);
    rows.push(...((data ?? []) as SpendRow[]));
    if ((data ?? []).length < PAGE) return ledgerSpendUsd(rows);
  }
}

/** Video and sound dollars for an episode, including takes that were later deleted. */
export async function getEpisodeSpendUsd(episodeId: string): Promise<number> {
  const db = createAdminClient();
  const { data: scenes, error: sceneError } = await db
    .from("scenes")
    .select("id")
    .eq("episode_id", episodeId);
  if (sceneError) throw new Error(sceneError.message);
  const sceneIds = (scenes ?? []).map((scene) => scene.id as string);
  const jobs = () =>
    db.from("video_jobs").select("estimate_usd, actual_usd, free:params->free").neq("state", "failed");
  const results = await Promise.all([
    ...(sceneIds.length ? [jobs().eq("kind", "take").in("params->>sceneId", sceneIds)] : []),
    jobs().eq("kind", "sound").eq("params->>episodeId", episodeId),
  ]);
  const reviews = await db.from("film_reviews").select("cost_usd").eq("episode_id", episodeId);
  if (reviews.error && !isMissingTable(reviews.error)) {
    throw new Error(`Could not check this episode's spending: ${reviews.error.message}`);
  }
  const edits = await db.from("film_finishes").select("edit_usd:plan->editUsd").eq("episode_id", episodeId);
  if (edits.error && !isMissingTable(edits.error)) {
    throw new Error(`Could not check this episode's spending: ${edits.error.message}`);
  }
  const reviewUsd =
    (reviews.data ?? []).reduce((sum, row) => sum + Number(row.cost_usd), 0) +
    ((edits.data ?? []) as Array<{ edit_usd: unknown }>).reduce((sum, row) => sum + Number(row.edit_usd ?? 0), 0);
  for (const { error } of results) {
    if (!error) continue;
    if (isMissingTable(error)) return 0;
    throw new Error(`Could not check this episode's spending: ${error.message}`);
  }
  return results
    .flatMap((result) => result.data ?? [])
    // Remakes we pay for don't use up the customer's limit.
    .filter((job) => job.free !== true)
    .reduce((sum, job) => sum + Number(job.actual_usd ?? job.estimate_usd), reviewUsd);
}

export class SpendLimitError extends Error {}

/** Call before any paid work. Throws a plain message when it would go over a limit. */
export async function assertWithinLimits(input: {
  userId: string;
  addUsd: number;
  episodeId?: string;
}): Promise<void> {
  const [limits, monthUsd, episodeUsd, unit] = await Promise.all([
    getSpendLimits(input.userId),
    getMonthSpendUsd(input.userId),
    input.episodeId ? getEpisodeSpendUsd(input.episodeId) : undefined,
    getPriceUnit(input.userId),
  ]);
  const problem = limitProblem({ addUsd: input.addUsd, monthUsd, episodeUsd, limits, unit });
  if (problem) throw new SpendLimitError(problem);
}
