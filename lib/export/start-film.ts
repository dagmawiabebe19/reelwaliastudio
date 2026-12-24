import "server-only";

import type { ExportJobParams } from "@/lib/ai/video/providers/types";
import { MERGE_ENDPOINT } from "@/lib/ai/video/providers/fal";
import type { TakeWithAsset } from "@/lib/db/takes";
import { TAKE_SELECT_CORE } from "@/lib/db/take-columns";
import { toBible } from "@/lib/episode-plan/series";
import {
  planFilmFinish,
  sameTiming,
  soundUsd,
  type FilmFinishPlan,
} from "@/lib/film/sound-plan";
import { lastFinish, queueFinish } from "@/lib/film/store";
import { lessonRules } from "@/lib/review/lessons";
import { nextMusicDb } from "@/lib/review/rules";
import { musicNotesInUse, queueReview } from "@/lib/review/store";
import { createAdminClient } from "@/lib/supabase/admin";
import { assertVideoJobsReady, insertVideoJob } from "@/lib/video-jobs/store";

/** fal bills $0.00017 per compute second; a short episode is well under a cent. */
const MERGE_ESTIMATE_USD = 0.01;

/** Starred takes in story order, ready to merge. */
export function buildExportParams(input: {
  episodeId: string;
  episodeTitle: string;
  orientation: string;
  takes: TakeWithAsset[];
}): ExportJobParams {
  const clips = input.takes
    .filter((take) => take.media_type === "video" && take.assets)
    .map((take) => ({
      bucket: take.assets!.bucket,
      storagePath: take.assets!.storage_path,
      durationSeconds: Number(take.duration_seconds ?? 0),
      hasAudio: Boolean(take.has_audio),
    }));
  if (!clips.length) throw new Error("Choose at least one finished clip first.");
  if (clips.some((clip) => !(clip.durationSeconds > 0))) {
    throw new Error("A chosen clip has no saved length, so the episode can't be checked. Remake it.");
  }
  const portrait = input.orientation === "portrait";
  return {
    episodeId: input.episodeId,
    episodeTitle: input.episodeTitle,
    clips,
    width: portrait ? 720 : 1280,
    height: portrait ? 1280 : 720,
  };
}

/** Chosen clips in story order. The caller must have checked who owns the episode. */
export async function listChosenClips(episodeId: string): Promise<TakeWithAsset[]> {
  const db = createAdminClient();
  const { data: scenes, error } = await db
    .from("scenes")
    .select("id")
    .eq("episode_id", episodeId)
    .neq("status", "archived")
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  const order = new Map((scenes ?? []).map((scene, index) => [scene.id as string, index]));
  if (!order.size) return [];
  const { data, error: takeError } = await db
    .from("takes")
    .select(TAKE_SELECT_CORE)
    .in("scene_id", [...order.keys()])
    .eq("starred", true)
    .eq("status", "ready")
    .eq("media_type", "video");
  if (takeError) throw new Error(takeError.message);
  return ((data ?? []) as unknown as TakeWithAsset[]).sort(
    (a, b) => order.get(a.scene_id)! - order.get(b.scene_id)! || a.take_number - b.take_number,
  );
}

/** Score, room sound and colour for these clips, from the show's own style. */
async function planFinish(input: {
  seriesId: string;
  episodeId: string;
  userId: string;
  episode: { title: string; logline: string | null };
  bible: unknown;
  takes: TakeWithAsset[];
}): Promise<FilmFinishPlan> {
  const db = createAdminClient();
  const [scenes, places, notes, lessons, before] = await Promise.all([
    db
      .from("scenes")
      .select("id, title, prompt")
      .in("id", [...new Set(input.takes.map((take) => take.scene_id))]),
    db
      .from("ingredients")
      .select("name, description")
      .eq("series_id", input.seriesId)
      .eq("kind", "location"),
    musicNotesInUse(input.episodeId),
    lessonRules(input.userId, input.seriesId, ["music"]),
    lastFinish(input.episodeId),
  ]);
  if (scenes.error || places.error) throw new Error((scenes.error ?? places.error)!.message);
  const bible = toBible(input.bible);
  const used = input.takes.filter((take) => take.media_type === "video" && take.assets);
  const plan = planFilmFinish({
    title: input.episode.title,
    logline: input.episode.logline,
    grade: bible.grade,
    music: bible.music,
    sound: bible.sound,
    places: (places.data ?? []) as Array<{ name: string; description: string | null }>,
    musicNotes: [
      ...notes.filter((note) => note.target === "music").map((note) => note.body),
      ...lessons,
    ],
    clips: used.map((take) => {
      const scene = scenes.data!.find((item) => item.id === take.scene_id);
      return {
        title: (scene?.title as string) ?? "",
        prompt: (scene?.prompt as string) ?? "",
        seconds: Number(take.duration_seconds ?? 0),
      };
    }),
  });
  return {
    ...plan,
    newMusic: notes.some((note) => note.target === "music"),
    musicDb: nextMusicDb(before?.plan.musicDb ?? 0, notes),
    shots: used.map((take) => ({
      sceneId: take.scene_id,
      takeId: take.id,
      title: (scenes.data!.find((item) => item.id === take.scene_id)?.title as string) ?? "",
      seconds: Number(take.duration_seconds ?? 0),
    })),
  };
}

/** What the music and room sound will cost. Free when the cut lengths didn't change. */
export async function filmSoundUsd(episodeId: string, takes: TakeWithAsset[]): Promise<number> {
  const lengths = takes.map((take) => Number(take.duration_seconds ?? 0));
  const before = await lastFinish(episodeId);
  if (before?.tracks.length && sameTiming(before.plan.clipSeconds, lengths)) return 0;
  return soundUsd(lengths.reduce((sum, seconds) => sum + seconds, 0));
}

/** Queue the join. Works from a page or the scheduled job; ownership is checked by the caller. */
export async function startFilm(input: {
  episodeId: string;
  seriesId: string;
  userId: string;
}): Promise<string> {
  const db = createAdminClient();
  const [episode, series, takes] = await Promise.all([
    db.from("episodes").select("title, logline").eq("id", input.episodeId).single(),
    db.from("series").select("default_orientation, bible").eq("id", input.seriesId).single(),
    listChosenClips(input.episodeId),
  ]);
  if (episode.error || series.error) throw new Error("Episode or show not found.");
  const params: ExportJobParams = buildExportParams({
    episodeId: input.episodeId,
    episodeTitle: episode.data.title as string,
    orientation: series.data.default_orientation as string,
    takes,
  });

  params.finish = await planFinish({
    ...input,
    episode: episode.data as { title: string; logline: string | null },
    bible: series.data.bible,
    takes,
  });

  // One clip needs no joining: the episode is that clip.
  const single = params.clips.length === 1 ? takes.find((take) => take.assets)! : null;
  if (!process.env.FAL_KEY?.trim()) throw new Error("The final episode needs FAL_KEY.");
  await assertVideoJobsReady();
  const { data: film, error } = await db
    .from("episode_exports")
    .insert({
      episode_id: input.episodeId,
      status: "pending",
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  await queueReview({ exportId: film.id as string, episodeId: input.episodeId, userId: input.userId });
  if (single?.assets) {
    const queued = await queueFinish({
      exportId: film.id as string,
      episodeId: input.episodeId,
      userId: input.userId,
      rawAssetId: single.assets.id,
      rawBucket: single.assets.bucket,
      rawPath: single.assets.storage_path,
      plan: params.finish,
    });
    if (!queued) {
      await db
        .from("episode_exports")
        .update({ status: "ready", asset_id: single.assets.id })
        .eq("id", film.id);
    }
    return film.id as string;
  }

  try {
    await insertVideoJob({
      kind: "export",
      export_id: film.id as string,
      user_id: input.userId,
      provider: "fal-merge",
      model: MERGE_ENDPOINT,
      params,
      state: "queued",
      estimate_usd: MERGE_ESTIMATE_USD,
    });
  } catch (failure) {
    await db
      .from("episode_exports")
      .update({
        status: "failed",
        error_message: failure instanceof Error ? failure.message : "Export failed.",
      })
      .eq("id", film.id);
    throw failure;
  }
  return film.id as string;
}
