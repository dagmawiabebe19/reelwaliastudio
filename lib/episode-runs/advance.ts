import "server-only";

import type { TakeJobParams } from "@/lib/ai/video/providers/types";
import { reserveCreditsChecked } from "@/lib/credits/meter";
import { assertWithinLimits, getPriceUnit } from "@/lib/credits/limits";
import { releaseReservation } from "@/lib/credits/mutations";
import {
  attentionMessage,
  decideItem,
  type EpisodeRun,
  type RunItem,
  keepOldVersion,
  keptMessage,
} from "@/lib/episode-runs/decide";
import { claimActiveRuns, updateRun } from "@/lib/episode-runs/store";
import { keepFirst, reviewClip, type ClipCheck } from "@/lib/film/clip-review";
import { listCurrentScenes, startFilm } from "@/lib/export/start-film";
import { getFinish } from "@/lib/film/store";
import { filmNotesInUse, settleNotes } from "@/lib/review/store";
import { createAdminClient } from "@/lib/supabase/admin";
import { takeCreditReference } from "@/lib/video-jobs/settle";
import { findVideoJob, insertVideoJob, videoJobStore } from "@/lib/video-jobs/store";

const LOCK_MS = 3 * 60_000;

/** Use one clip for a shot in the film, replacing any other choice. */
export async function chooseTake(sceneId: string, takeId: string): Promise<void> {
  const db = createAdminClient();
  const { error } = await db
    .from("takes")
    .update({ starred: true })
    .eq("id", takeId)
    .eq("scene_id", sceneId);
  if (error) throw new Error(error.message);
  const { error: clearError } = await db
    .from("takes")
    .update({ starred: false })
    .eq("scene_id", sceneId)
    .eq("starred", true)
    .neq("id", takeId);
  if (clearError) throw new Error(clearError.message);
}

/** Queue the same shot once more from its saved snapshot, with a correction if the first one was weak. */
async function makeAgain(run: EpisodeRun, item: RunItem, fix?: string): Promise<string> {
  const db = createAdminClient();
  const old = await findVideoJob("take_id", item.takeId!);
  if (!old) throw new Error("The first try could not be found.");
  const saved = old.params as TakeJobParams;
  // Our own check turned the first clip down, so a customer doesn't pay for the second.
  const free = fix !== undefined && (await getPriceUnit(run.user_id)) === "credits";
  const params: TakeJobParams = { ...saved, free };
  if (fix) params.prompt = `${saved.prompt}\n\nImportant: ${fix}`;
  if (!free) {
    await assertWithinLimits({
      userId: run.user_id,
      episodeId: run.episode_id,
      addUsd: Number(old.estimate_usd),
    });
  }
  const { data: last } = await db
    .from("takes")
    .select("take_number")
    .eq("scene_id", item.sceneId)
    .order("take_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  const { data: take, error } = await db
    .from("takes")
    .insert({
      scene_id: item.sceneId,
      take_number: Number(last?.take_number ?? 0) + 1,
      media_type: "video",
      model: old.model,
      resolution: params.resolution,
      duration_seconds: params.durationSeconds,
      status: "pending",
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const takeId = take.id as string;

  let reservationId: string | null = null;
  let jobId: string | null = null;
  try {
    const job = await insertVideoJob({
      kind: "take",
      take_id: takeId,
      user_id: run.user_id,
      provider: old.provider,
      model: old.model,
      params,
      estimate_credits: old.estimate_credits,
      estimate_usd: old.estimate_usd,
    });
    jobId = job.id;
    if (!free) {
      reservationId = await reserveCreditsChecked(
        run.user_id,
        old.estimate_credits,
        takeCreditReference(takeId),
        { model: old.model, retry: true },
      );
    }
    const queued = await videoJobStore.transition(job.id, "reserving", {
      state: "queued",
      reservation_id: reservationId,
    });
    if (!queued) throw new Error("The second try was cancelled before it started.");
    return takeId;
  } catch (failure) {
    const message = failure instanceof Error ? failure.message : "The second try could not start.";
    if (reservationId) await releaseReservation(reservationId).catch(() => undefined);
    if (jobId) {
      await videoJobStore
        .transition(jobId, "reserving", { state: "failed", last_error: message })
        .catch(() => undefined);
    }
    await db.from("takes").update({ status: "failed", error_message: message }).eq("id", takeId);
    throw failure;
  }
}

async function getCheck(takeId: string): Promise<ClipCheck | null> {
  const { data, error } = await createAdminClient()
    .from("clip_checks")
    .select("*")
    .eq("take_id", takeId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as ClipCheck | null;
}

/** Look at a finished clip's quality check. Returns true while there is something to wait for. */
async function reviewItem(
  run: EpisodeRun,
  items: RunItem[],
  item: RunItem,
  readyAt: string,
): Promise<boolean> {
  const [check, job] = await Promise.all([
    getCheck(item.takeId!),
    findVideoJob("take_id", item.takeId!),
  ]);
  const spent = items.reduce((sum, other) => sum + (other.remadeUsd ?? 0), 0);
  const clipUsd = Number(job?.estimate_usd ?? Infinity);
  const verdict = reviewClip({
    check,
    readyAt,
    now: Date.now(),
    remade: Boolean(item.remade),
    allowanceLeftUsd: Number(run.remake_usd ?? 0) - spent,
    clipUsd,
  });
  if (verdict === "wait") return true;
  if (verdict === "accept") {
    if (item.fallbackTakeId && keepFirst(await getCheck(item.fallbackTakeId), check)) {
      item.takeId = item.fallbackTakeId;
      item.fallbackTakeId = null;
      await updateRun(run.id, { items });
    }
    return false;
  }
  const first = item.takeId;
  // Saved before anything is queued, so a crash can never lead to a second remake.
  Object.assign(item, { remade: true, retried: true, remadeUsd: clipUsd, fallbackTakeId: first });
  await updateRun(run.id, { items });
  try {
    item.takeId = await makeAgain(run, item, check?.fix || check?.problems.join(" ") || "");
    await updateRun(run.id, { items });
    return true;
  } catch (error) {
    // Over a limit, for example. The first clip is still usable.
    console.error("[episode-runs] remake could not start", error);
    item.takeId = first;
    return false;
  }
}

async function advanceMaking(run: EpisodeRun): Promise<void> {
  const db = createAdminClient();
  const items = run.items.map((item) => ({ ...item }));
  const failed: Array<{ title: string; error?: string }> = [];
  const open = new Set<string>();

  for (const item of items) {
    const [{ data: take, error }, job] = item.takeId
      ? await Promise.all([
          db.from("takes").select("status, error_message, updated_at").eq("id", item.takeId).maybeSingle(),
          findVideoJob("take_id", item.takeId),
        ])
      : [{ data: null, error: null }, null];
    // A database hiccup is not a failed clip. Try again next minute.
    if (error) throw new Error(error.message);
    const decision = decideItem(
      item,
      take as { status: string; error_message: string | null } | null,
      job as unknown as { state: string; last_error: string | null } | null,
    );
    if (decision.state === "waiting") open.add(item.sceneId);
    if (decision.state === "ready" && (await reviewItem(run, items, item, take!.updated_at as string))) {
      open.add(item.sceneId);
    }
    if (decision.state === "failed" && item.fallbackTakeId) {
      // The remake didn't work out, so use the first clip.
      item.takeId = item.fallbackTakeId;
      item.fallbackTakeId = null;
      await updateRun(run.id, { items });
      continue;
    }
    if (decision.state === "failed" && keepOldVersion(item, decision.error)) {
      await updateRun(run.id, { items });
      continue;
    }
    if (decision.state === "failed") failed.push({ title: item.title, error: decision.error });
    if (decision.state === "retry") {
      // Saved before anything is queued, so a crash can never lead to a third try.
      item.retried = true;
      await updateRun(run.id, { items });
      try {
        item.takeId = await makeAgain(run, item);
        open.add(item.sceneId);
        await updateRun(run.id, { items });
      } catch (failure) {
        const error = failure instanceof Error ? failure.message : decision.error;
        if (keepOldVersion(item, error)) await updateRun(run.id, { items });
        else failed.push({ title: item.title, error });
      }
    }
  }

  const settled = items.filter((item) => !item.settled && !open.has(item.sceneId));
  if (settled.length) {
    for (const item of settled) item.settled = true;
    await updateRun(run.id, { items });
  }
  if (open.size) return;
  if (failed.length) {
    await settleNotes(run.id, "open");
    await updateRun(run.id, { status: "attention", message: attentionMessage(failed) });
    return;
  }
  const kept = items.filter((item) => item.redoFailed);
  if (kept.length && kept.length === items.length && !(await filmNotesInUse(run.episode_id)).length) {
    await settleNotes(run.id, "open");
    await updateRun(run.id, {
      status: "attention",
      message: `${attentionMessage(kept.map((item) => ({ title: item.title, error: item.redoFailed })))} Your episode has not changed.`,
    });
    return;
  }
  for (const item of items) await chooseTake(item.sceneId, item.takeId!);

  const settleShots = async () => {
    await settleNotes(run.id, "open", { target: "shot", sceneIds: kept.map((item) => item.sceneId) });
    await settleNotes(run.id, "redone", { target: "shot" });
  };
  const missing = await chooseMissingClips(run.episode_id);
  if (missing.length) {
    // The new clips are in use, so their notes are done even though the film has to wait.
    await settleShots();
    await settleNotes(run.id, "open");
    await updateRun(run.id, {
      status: "attention",
      message: `No finished clip for: ${missing.join(", ")}. Press Make episode to finish it.`,
    });
    return;
  }
  const exportId = await startFilm({
    episodeId: run.episode_id,
    seriesId: run.series_id,
    userId: run.user_id,
  });
  await settleShots();
  await updateRun(run.id, { status: "joining", export_id: exportId });
}

/** Pick the newest finished clip for shots with no choice yet. Returns shots with no clip at all. */
export async function chooseMissingClips(episodeId: string): Promise<string[]> {
  const db = createAdminClient();
  const { scenes } = await listCurrentScenes(episodeId);
  if (!scenes.length) return [];
  const { data: takes, error: takeError } = await db
    .from("takes")
    .select("id, scene_id, starred, take_number")
    .in(
      "scene_id",
      scenes.map((scene) => scene.id),
    )
    .eq("status", "ready")
    .eq("media_type", "video")
    .order("take_number", { ascending: false });
  if (takeError) throw new Error(takeError.message);
  const missing: string[] = [];
  for (const scene of scenes) {
    const mine = (takes ?? []).filter((take) => take.scene_id === scene.id);
    if (!mine.length) missing.push(scene.title);
    else await chooseTake(scene.id, (mine.find((take) => take.starred) ?? mine[0]).id as string);
  }
  return missing;
}

async function advanceJoining(run: EpisodeRun): Promise<void> {
  const { data: film, error } = await createAdminClient()
    .from("episode_exports")
    .select("status, error_message")
    .eq("id", run.export_id ?? "")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (film?.status === "ready") {
    // Without a finished mix the film has no new music, so those notes stay open.
    const finish = run.export_id ? await getFinish(run.export_id) : null;
    // The same goes for the edit. A stand-in edit names no clips.
    if (!finish?.plan.cut?.takes.length) await settleNotes(run.id, "open", { target: "edit" });
    await settleNotes(run.id, finish?.status === "done" ? "redone" : "open");
    await updateRun(run.id, { status: "done", message: keptMessage(run.items) });
  } else if (!film || film.status === "failed") {
    await settleNotes(run.id, "open");
    await updateRun(run.id, {
      status: "attention",
      message: `All clips are ready, but joining them failed. ${film?.error_message ?? ""} Press Make episode to join them again.`,
    });
  }
}

/** Move every active episode one step. Called by the scheduled job and by open pages. */
export async function advanceEpisodeRuns(): Promise<void> {
  for (const run of await claimActiveRuns(LOCK_MS)) {
    try {
      await (run.status === "joining" ? advanceJoining(run) : advanceMaking(run));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[episode-runs] step failed", { runId: run.id, message });
      // Show why it is waiting; the next minute tries again.
      await updateRun(run.id, { message }).catch(() => undefined);
    }
    await updateRun(run.id, { locked_until: new Date().toISOString() }).catch(() => undefined);
  }
}
