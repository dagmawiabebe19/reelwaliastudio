import "server-only";

import type { TakeWithAsset } from "@/lib/db/takes";
import { listScenesByEpisode } from "@/lib/db/scenes";
import { getFinish } from "@/lib/film/store";
import { planRedo } from "@/lib/review/redo";
import {
  EXEC_NOTE_USD,
  shotAt,
  shotsForFilm,
  type PlacedShot,
  type ReviewNote,
  type ReviewStatus,
} from "@/lib/review/rules";
import { getReview, listNotes, reviewsReady } from "@/lib/review/store";

/** Where each shot sits in this film. */
export async function filmShots(
  episodeId: string,
  exportId: string,
  chosen: TakeWithAsset[],
): Promise<PlacedShot[]> {
  const [finish, scenes] = await Promise.all([getFinish(exportId), listScenesByEpisode(episodeId)]);
  return shotsForFilm(
    finish?.plan.shots,
    finish?.plan.clipSeconds,
    chosen.map((take) => ({
      sceneId: take.scene_id,
      takeId: take.id,
      title: scenes.find((scene) => scene.id === take.scene_id)?.title ?? "",
      seconds: Number(take.duration_seconds ?? 0),
    })),
  );
}

/** Notes for the newest film, and what redoing them would cost. Null until the migration has run. */
export async function getReviewStatus(input: {
  seriesId: string;
  episodeId: string;
  exportId: string;
  chosen: TakeWithAsset[];
  only?: number[];
}): Promise<ReviewStatus | null> {
  if (!(await reviewsReady())) return null;
  const [review, notes, shots, finish] = await Promise.all([
    getReview(input.exportId),
    listNotes(input.episodeId),
    filmShots(input.episodeId, input.exportId, input.chosen),
    getFinish(input.exportId),
  ]);
  const redo = await planRedo({ ...input, notes });
  // Notes follow their shot, so they still point at the right moment after a redo.
  const now = (note: ReviewNote) => {
    if (note.export_id === input.exportId) return note.at_seconds;
    const shot = shots.find((item) => item.sceneId === note.scene_id);
    return shot ? shot.start + Math.min(note.shot_seconds, Math.max(0, shot.seconds - 0.1)) : note.at_seconds;
  };
  return {
    exec: !review ? "none" : review.status === "waiting" ? "checking" : review.status,
    execUsd: EXEC_NOTE_USD,
    musicCutDb: finish?.plan.musicCutDb ?? 0,
    notes: notes
      .map((note) => {
        const at = now(note);
        return {
          id: note.id,
          number: note.number,
          author: note.author,
          at,
          shot: (shots.find((item) => item.sceneId === note.scene_id) ?? shotAt(shots, at))?.title ?? null,
          body: note.body,
          fix: note.fix,
          target: note.target,
          topic: note.topic,
          status: note.status,
        };
      })
      .toSorted((a, b) => a.at - b.at || a.number - b.number),
    redo: redo?.view ?? null,
  };
}
