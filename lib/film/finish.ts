import "server-only";

import { writeFile } from "node:fs/promises";
import path from "node:path";
import { reserveCreditsChecked } from "@/lib/credits/meter";
import { assertWithinLimits } from "@/lib/credits/limits";
import { releaseReservation } from "@/lib/credits/mutations";
import { usdToCredits } from "@/lib/credits/pricing";
import { buildGeneratedAssetPath, createAsset } from "@/lib/db/assets";
import { withTempFolder } from "@/lib/film/ffmpeg";
import { mixFilm } from "@/lib/film/mix";
import { editFilm } from "@/lib/film/edit";
import { sameTakes } from "@/lib/film/edit-rules";
import { cueUsd, planAfterEdit, sameTiming, type SoundJobParams } from "@/lib/film/sound-plan";
import { lastFinish, type FilmFinish, type FilmTrack } from "@/lib/film/store";
import { probeMp4 } from "@/lib/media/mp4-probe";
import { createAdminClient } from "@/lib/supabase/admin";
import { soundPath } from "@/lib/video-jobs/settle";
import { findVideoJob, insertVideoJob, videoJobStore } from "@/lib/video-jobs/store";

const MINUTE = 60_000;
/** After this the episode is finished with whatever sound is ready. */
const SOUND_WAIT_MS = 40 * MINUTE;
/** Longer than a server run can live. */
const STALE_MIX_MS = 6 * MINUTE;
const MAX_ATTEMPTS = 2;
const BUCKET = "assets";
const age = (at: string | null) => (at ? Date.now() - Date.parse(at) : Infinity);
const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Moves on only if nobody else did first. */
async function move(
  film: FilmFinish,
  patch: Partial<Pick<FilmFinish, "status" | "tracks" | "attempts" | "note" | "plan" | "raw_bucket" | "raw_path" | "raw_asset_id">> & { claimed_at?: string },
): Promise<boolean> {
  let query = createAdminClient()
    .from("film_finishes")
    .update(patch)
    .eq("export_id", film.export_id)
    .eq("status", film.status);
  query = film.claimed_at ? query.eq("claimed_at", film.claimed_at) : query.is("claimed_at", null);
  const { data, error } = await query.select("export_id");
  if (error) throw new Error(error.message);
  if (data?.length) Object.assign(film, patch);
  return Boolean(data?.length);
}

async function publish(film: FilmFinish, assetId: string, note: string | null, status: "done" | "failed") {
  const { error } = await createAdminClient()
    .from("episode_exports")
    .update({ status: "ready", asset_id: assetId, error_message: null })
    .eq("id", film.export_id);
  if (error) throw new Error(error.message);
  await move(film, { status, note });
}

async function orderTrack(film: FilmFinish, track: FilmTrack, prompt: string): Promise<void> {
  const params: SoundJobParams = {
    role: track.role,
    prompt,
    startSeconds: track.startSeconds,
    seconds: track.seconds,
    episodeId: film.episode_id,
    exportId: film.export_id,
    film: { bucket: film.raw_bucket, storagePath: film.raw_path },
  };
  const usd = cueUsd(track);
  const credits = usdToCredits(usd);
  await assertWithinLimits({ userId: film.user_id, episodeId: film.episode_id, addUsd: usd });
  await insertVideoJob({
    id: track.jobId,
    kind: "sound",
    user_id: film.user_id,
    provider: "fal-sound",
    model: track.role,
    params,
    estimate_credits: credits,
    estimate_usd: usd,
  });
  let reservationId: string | null = null;
  try {
    reservationId = await reserveCreditsChecked(film.user_id, credits, `film-sound:${track.jobId}`, {
      episodeId: film.episode_id,
      role: track.role,
    });
    const queued = await videoJobStore.transition(track.jobId, "reserving", {
      state: "queued",
      reservation_id: reservationId,
    });
    if (!queued) throw new Error("The sound was cancelled before it started.");
  } catch (error) {
    if (reservationId) await releaseReservation(reservationId).catch(() => undefined);
    await videoJobStore.transition(track.jobId, "reserving", { state: "failed", last_error: text(error) });
    throw error;
  }
}

async function saveVideo(film: FilmFinish, name: string, buffer: Buffer, about: { model: string; prompt: string }) {
  const db = createAdminClient();
  const info = probeMp4(buffer);
  const storagePath = buildGeneratedAssetPath(film.user_id, film.episode_id, "mp4", `${film.export_id}-${name}`);
  const { error } = await db.storage.from(BUCKET).upload(storagePath, buffer, { contentType: "video/mp4", upsert: true });
  if (error) throw new Error(`Could not save the episode: ${error.message}`);
  const { data: existing } = await db
    .from("assets")
    .select("id")
    .eq("bucket", BUCKET)
    .eq("storage_path", storagePath)
    .limit(1)
    .maybeSingle();
  if (existing) return { storagePath, assetId: existing.id as string };
  const asset = await createAsset(
    {
      bucket: BUCKET,
      storagePath,
      mediaType: "video",
      width: info.width,
      height: info.height,
      durationMs: Math.round((info.durationSeconds ?? 0) * 1000),
      source: "generated",
      ...about,
    },
    { db, ownerId: film.user_id },
  );
  return { storagePath, assetId: asset.id };
}

/**
 * The edit: the best moments of the clips, cut together before the score is made for them.
 * An edit that doesn't work out never holds the episode back: the clips are joined as they are.
 */
async function edit(film: FilmFinish): Promise<void> {
  const { plan } = film;
  if (!plan.brief || !plan.shots?.length || plan.cut) return;
  const before = await lastFinish(film.episode_id);
  if (!plan.newEdit && before?.plan.cut && sameTakes(before.plan.cut.takes, plan.shots.map((shot) => shot.takeId))) {
    const { cut, shots } = before.plan;
    const again = planAfterEdit(plan, cut, plan.shots.map(() => ({ start: 0 })));
    await move(film, {
      plan: { ...plan, ...again, shots, cut },
      raw_bucket: before.raw_bucket,
      raw_path: before.raw_path,
      raw_asset_id: before.raw_asset_id,
      claimed_at: new Date().toISOString(),
    });
    return;
  }
  // Claimed before anything is paid. If this run dies, the next one joins the clips as they are.
  if (!(await move(film, { claimed_at: new Date().toISOString() }))) throw new Error("Another run has this film.");
  const save = async (patch: Parameters<typeof move>[1]) => {
    if (!(await move(film, patch))) throw new Error("Another run has this film.");
  };
  const { cut, clips, buffer } = await editFilm(film, (editUsd) => save({ plan: { ...film.plan, editUsd } }));
  const { storagePath, assetId } = await saveVideo(film, "edit", buffer, { model: "edit", prompt: "Edited episode, before music" });
  await save({
    plan: { ...film.plan, ...planAfterEdit(plan, cut, clips), cut },
    raw_bucket: BUCKET,
    raw_path: storagePath,
    raw_asset_id: assetId,
  });
}

async function startSound(film: FilmFinish): Promise<void> {
  const before = await lastFinish(film.episode_id);
  if (!film.plan.newMusic && before?.tracks.length && sameTiming(before.plan.clipSeconds, film.plan.clipSeconds)) {
    const jobs = await Promise.all(before.tracks.map((track) => findVideoJob("id", track.jobId)));
    if (jobs.every((job) => job?.state === "succeeded")) {
      await move(film, { status: "sound", tracks: before.tracks, claimed_at: new Date().toISOString() });
      return;
    }
  }
  const tracks = film.plan.cues.map((cue): FilmTrack => {
    const jobId = crypto.randomUUID();
    return {
      jobId,
      role: cue.role,
      startSeconds: cue.startSeconds,
      seconds: cue.seconds,
      path: soundPath(film.user_id, film.episode_id, jobId),
    };
  });
  // Saved before anything is ordered, so a crash can never order the same music twice.
  if (!(await move(film, { status: "sound", tracks, claimed_at: new Date().toISOString() }))) return;
  for (const [index, track] of tracks.entries()) {
    try {
      await orderTrack(film, track, film.plan.cues[index].prompt);
    } catch (error) {
      console.error("[film] sound could not start", { exportId: film.export_id, error: text(error) });
    }
  }
}

async function readyTracks(film: FilmFinish): Promise<{ waiting: boolean; ready: FilmTrack[] }> {
  const jobs = await Promise.all(film.tracks.map((track) => findVideoJob("id", track.jobId)));
  const late = age(film.created_at) > SOUND_WAIT_MS;
  const waiting = jobs.some((job) =>
    job ? !["succeeded", "failed"].includes(job.state) : age(film.claimed_at) < 5 * MINUTE,
  );
  return {
    waiting: waiting && !late,
    ready: film.tracks.filter((_, index) => jobs[index]?.state === "succeeded"),
  };
}

async function save(bucket: string, storagePath: string, file: string): Promise<void> {
  const { data, error } = await createAdminClient().storage.from(bucket).download(storagePath);
  if (error || !data) throw new Error("A file for the final episode is missing from storage.");
  await writeFile(file, Buffer.from(await data.arrayBuffer()));
}

async function mix(film: FilmFinish, ready: FilmTrack[]): Promise<void> {
  const claimed = await move(film, {
    status: "mixing",
    attempts: film.attempts + 1,
    claimed_at: new Date().toISOString(),
  });
  if (!claimed) return;
  await withTempFolder(async (folder) => {
    const source = path.join(folder, "film.mp4");
    const tracks = ready.map((track, index) => ({ ...track, file: path.join(folder, `track-${index}`) }));
    await Promise.all([
      save(film.raw_bucket, film.raw_path, source),
      ...tracks.map((track) => save(BUCKET, track.path, track.file)),
    ]);
    const { buffer, musicCutDb } = await mixFilm({ folder, film: source, tracks, plan: film.plan });
    if (musicCutDb) {
      await createAdminClient()
        .from("film_finishes")
        .update({ plan: { ...film.plan, musicCutDb } })
        .eq("export_id", film.export_id);
    }
    const { assetId } = await saveVideo(film, "final", buffer, { model: "final-mix", prompt: "Final episode" });
    const missing = [
      ready.some((track) => track.role === "music") ? "" : "music",
      film.tracks.every((track) => track.role === "music" || ready.includes(track)) ? "" : "some room sound",
    ].filter(Boolean);
    await publish(
      film,
      assetId,
      [
        missing.length ? `This version has no ${missing.join(" or ")}: it could not be made.` : "",
        film.plan.brief?.ad && !film.plan.cut ? "The end card could not be added, so the ad ends on its last clip." : "",
      ]
        .filter(Boolean)
        .join(" ") || null,
      // Not "done", so the missing sound is tried again on the next update.
      missing.length ? "failed" : "done",
    );
  });
}

async function advance(film: FilmFinish): Promise<void> {
  if (film.status === "new") {
    // Someone is editing it right now.
    if (film.claimed_at && age(film.claimed_at) < STALE_MIX_MS) return;
    if (!film.claimed_at) {
      try {
        await edit(film);
      } catch (error) {
        console.error("[film] the edit didn't work, joining the clips as they are", {
          exportId: film.export_id,
          error: text(error),
        });
      }
    }
    return startSound(film);
  }
  if (film.status === "mixing" && age(film.claimed_at) < STALE_MIX_MS) return;
  const { waiting, ready } = await readyTracks(film);
  if (waiting) return;
  if (film.attempts >= MAX_ATTEMPTS) {
    // The clips are paid for, so an editing problem never holds the episode back.
    await publish(
      film,
      film.raw_asset_id,
      "The final mix didn't work, so this version has the clips joined without added music.",
      "failed",
    );
    return;
  }
  await mix(film, ready);
}

/** Called every minute by /api/cron/film. */
export async function advanceFilms(deadline: number): Promise<void> {
  const { data, error } = await createAdminClient()
    .from("film_finishes")
    .select("*")
    .in("status", ["new", "sound", "mixing"])
    .order("created_at", { ascending: true })
    .limit(20);
  if (error) throw new Error(error.message);
  for (const film of (data ?? []) as FilmFinish[]) {
    if (Date.now() > deadline) return;
    try {
      await advance(film);
    } catch (failure) {
      console.error("[film] step failed", { exportId: film.export_id, error: text(failure) });
      // Go back for one more try; attempts are already counted.
      if (film.status === "mixing") {
        await move(film, { status: "sound" }).catch(() => undefined);
      }
    }
  }
}
