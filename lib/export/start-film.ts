import "server-only";

import type { ExportJobParams } from "@/lib/ai/video/providers/types";
import { MERGE_ENDPOINT } from "@/lib/ai/video/providers/fal";
import type { TakeWithAsset } from "@/lib/db/takes";
import { TAKE_SELECT_CORE } from "@/lib/db/take-columns";
import { toBible } from "@/lib/episode-plan/series";
import { EDIT_USD, sameTakes } from "@/lib/film/edit-rules";
import {
  planFilmFinish,
  soundUsd,
  toGrade,
  type FilmFinishPlan,
} from "@/lib/film/sound-plan";
import { lastFinish, queueFinish } from "@/lib/film/store";
import { currentVersions } from "@/lib/production/scene-versions";
import { lessonRules } from "@/lib/review/lessons";
import { nextMusicDb } from "@/lib/review/rules";
import { filmNotesInUse, queueReview } from "@/lib/review/store";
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

/** The scenes this episode uses, in story order, and which older versions they replace. */
export async function listCurrentScenes(episodeId: string) {
  const db = createAdminClient();
  const { data: scenes, error } = await db
    .from("scenes")
    .select("id, title, created_at")
    .eq("episode_id", episodeId)
    .neq("status", "archived")
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  if (!scenes?.length) return { scenes: [], replacedBy: new Map<string, string>() };
  const { data: takes, error: takeError } = await db
    .from("takes")
    .select("scene_id, status, created_at")
    .in("scene_id", scenes.map((scene) => scene.id));
  if (takeError) throw new Error(takeError.message);
  return currentVersions(
    scenes as Array<{ id: string; title: string; created_at: string }>,
    (takes ?? []) as Array<{ scene_id: string; status: string; created_at: string }>,
  );
}

/** Chosen clips in story order, one version of each scene. The caller must have checked who owns the episode. */
export async function listChosenClips(episodeId: string): Promise<TakeWithAsset[]> {
  const db = createAdminClient();
  const { scenes } = await listCurrentScenes(episodeId);
  const order = new Map(scenes.map((scene, index) => [scene.id, index]));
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
  const bible = toBible(input.bible);
  const { ad } = bible;
  const version = ad?.versions.find((item) => item.episodeId === input.episodeId);
  // Lessons come from dramas. A commercial follows its own brief.
  const lessonsFor = (scope: "music" | "story") => (ad ? [] : lessonRules(input.userId, input.seriesId, [scope]));
  const [scenes, places, notes, lessons, editLessons, before] = await Promise.all([
    db
      .from("scenes")
      .select("id, title, prompt")
      .in("id", [...new Set(input.takes.map((take) => take.scene_id))]),
    db
      .from("ingredients")
      .select("name, description")
      .eq("series_id", input.seriesId)
      .eq("kind", "location"),
    filmNotesInUse(input.episodeId),
    lessonsFor("music"),
    lessonsFor("story"),
    lastFinish(input.episodeId),
  ]);
  if (scenes.error || places.error) throw new Error((scenes.error ?? places.error)!.message);
  const used = input.takes.filter((take) => take.media_type === "video" && take.assets);
  const plan = planFilmFinish({
    title: input.episode.title,
    logline: input.episode.logline,
    grade: version?.grade ? toGrade(version.grade) : bible.grade,
    music: version?.music || bible.music,
    sound: version?.sound || bible.sound,
    ...(bible.anime ? { anime: true } : {}),
    ...(ad ? { ad: { seconds: ad.seconds, product: ad.product, card: ad.card } } : {}),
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
  const editNotes = notes
    .filter((note) => note.target === "edit")
    .map((note) => {
      const title = scenes.data!.find((item) => item.id === note.scene_id)?.title;
      const where = title ? `In "${title}", around second ${Math.round(note.shot_seconds)} of that clip: ` : "";
      return `${where}${note.body}${note.fix ? ` ${note.fix}` : ""}`;
    });
  return {
    ...plan,
    newEdit: editNotes.length > 0,
    editNotes: [...editNotes, ...editLessons],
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

/** What the edit, music and room sound will cost. Free when the same clips were already edited and scored. */
export async function filmFinishUsd(episodeId: string, takes: TakeWithAsset[]): Promise<number> {
  const before = await lastFinish(episodeId);
  const same = sameTakes(before?.plan.cut?.takes, takes.map((take) => take.id));
  if (same && before?.tracks.length) return 0;
  const seconds = takes.reduce((sum, take) => sum + Number(take.duration_seconds ?? 0), 0);
  return seconds > 0 ? EDIT_USD + soundUsd(seconds) : 0;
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
