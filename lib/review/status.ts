import "server-only";

import { priceIn, type PriceUnit } from "@/lib/credits/price";
import type { TakeWithAsset } from "@/lib/db/takes";
import { filmShots } from "@/lib/film/film-shots";
import { getFinish } from "@/lib/film/store";
import { planRedo } from "@/lib/review/redo";
import {
  EXEC_NOTE_USD,
  findMoment,
  shotAt,
  type ReviewNote,
  type ReviewStatus,
} from "@/lib/review/rules";
import { getReview, listNotes, reviewsReady } from "@/lib/review/store";

/** Notes for the newest film, and what redoing them would cost. Null until the migration has run. */
export async function getReviewStatus(input: {
  seriesId: string;
  episodeId: string;
  exportId: string;
  chosen: TakeWithAsset[];
  unit: PriceUnit;
  only?: number[];
}): Promise<ReviewStatus | null> {
  if (!(await reviewsReady())) return null;
  const [review, notes, shots, finish] = await Promise.all([
    getReview(input.exportId),
    listNotes(input.episodeId),
    filmShots(input.exportId),
    getFinish(input.exportId),
  ]);
  const redo = await planRedo({ ...input, notes });
  // Notes follow their shot, so they still point at the right moment after a redo.
  const now = (note: ReviewNote) =>
    note.export_id === input.exportId
      ? note.at_seconds
      : (findMoment(shots, note.scene_id, note.shot_seconds) ?? note.at_seconds);
  const cut = finish?.plan.cut;
  return {
    exec: !review ? "none" : review.status === "waiting" ? "checking" : review.status,
    execCost: priceIn(input.unit, EXEC_NOTE_USD),
    musicCutDb: finish?.plan.musicCutDb ?? 0,
    edit: cut
      ? {
          summary: cut.summary,
          seconds: cut.pieces.reduce((sum, piece) => sum + piece.to - piece.from, cut.card ?? 0),
          sourceSeconds: cut.sourceSeconds,
        }
      : null,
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
