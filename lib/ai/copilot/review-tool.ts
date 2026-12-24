import "server-only";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { getPriceUnit } from "@/lib/credits/limits";
import { formatPrice } from "@/lib/credits/price";
import { verifyEpisodeOwnership } from "@/lib/db/audio-lines";
import { getLatestEpisodeExport } from "@/lib/db/episode-exports";
import { listScenesByEpisode } from "@/lib/db/scenes";
import { listChosenClips } from "@/lib/export/start-film";
import { startRedo } from "@/lib/review/redo";
import { NOTE_TARGETS, priceWasShown, timecode } from "@/lib/review/rules";
import { getReviewStatus } from "@/lib/review/status";
import { changeNote, listNotes, REVIEW_SETUP_MESSAGE } from "@/lib/review/store";
import { runVideoJobs } from "@/lib/video-jobs";

/** Notes and redo for the co-pilot. The price check is here, so the AI can't skip it. */
export async function reviewTool(input: {
  seriesId: string;
  episodeId: string;
  userId: string;
  only?: number[];
  start: boolean;
  lastReply: string | null;
}): Promise<Record<string, unknown>> {
  await verifyEpisodeOwnership(input.episodeId);
  const film = await getLatestEpisodeExport(input.episodeId);
  if (film?.status !== "ready") return { error: "This episode has no finished version to redo yet." };
  const unit = await getPriceUnit(input.userId);
  const review = await getReviewStatus({
    unit,
    seriesId: input.seriesId,
    episodeId: input.episodeId,
    exportId: film.id,
    chosen: await listChosenClips(input.episodeId),
    only: input.only,
  });
  if (!review) return { error: REVIEW_SETUP_MESSAGE };
  const { redo } = review;
  const texts = new Map((await listScenesByEpisode(input.episodeId)).map((scene) => [scene.title, scene.prompt]));
  const summary = {
    edit: review.edit,
    exec_note: review.exec,
    notes: review.notes
      .filter((note) => note.status === "open" && (!input.only?.length || input.only.includes(note.number)))
      .map((note) => ({
        number: note.number,
        time: timecode(note.at),
        from: note.author === "exec" ? "Exec note" : "user",
        topic: note.topic,
        shot: note.shot,
        shot_text: note.target === "shot" ? (texts.get(note.shot ?? "") ?? "").slice(0, 1200) : undefined,
        note: note.body,
        fix: note.fix,
        changes: note.target,
      })),
    redo: redo && {
      note_numbers: redo.numbers,
      remakes_shots: redo.shots,
      edits_again: redo.edit,
      new_music: redo.music,
      music_volume: redo.volume,
      price: formatPrice(unit, redo.cost),
      problems: redo.problems,
    },
  };
  if (!input.start) return summary;
  if (!redo) return { error: "There are no open notes that ask for a change." };
  if (!priceWasShown(input.lastReply, formatPrice(unit, redo.cost))) {
    return { ...summary, started: false, next: "Show the user this exact price, ask if you should go ahead, and stop." };
  }
  await startRedo({ ...input, approved: redo.cost });
  after(() => runVideoJobs({ budgetMs: 150_000 }));
  revalidatePath(`/series/${input.seriesId}/episodes/${input.episodeId}`);
  return { started: true, note_numbers: redo.numbers, remakes_shots: redo.shots, price: formatPrice(unit, redo.cost) };
}

/** The co-pilot writes exact directions for a note, so the user never has to. Free. The user's own words stay. */
export async function directNoteTool(input: {
  episodeId: string;
  number: number;
  fix: string;
  changes?: string;
}): Promise<Record<string, unknown>> {
  await verifyEpisodeOwnership(input.episodeId);
  const note = (await listNotes(input.episodeId)).find((item) => item.number === input.number);
  if (note?.status !== "open") return { error: `There is no open note ${input.number}.` };
  const fix = input.fix.trim().slice(0, 800);
  if (!fix) return { error: "Write the directions for this note." };
  const target = NOTE_TARGETS.find((name) => name === input.changes);
  await changeNote(input.episodeId, note.id, { fix, ...(target ? { target } : {}) });
  return { saved: true, number: input.number, fix, changes: target ?? note.target };
}
