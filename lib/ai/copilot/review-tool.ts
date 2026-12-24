import "server-only";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { formatUsd } from "@/lib/credits/format";
import { verifyEpisodeOwnership } from "@/lib/db/audio-lines";
import { getLatestEpisodeExport } from "@/lib/db/episode-exports";
import { listChosenClips } from "@/lib/export/start-film";
import { startRedo } from "@/lib/review/redo";
import { priceWasShown, timecode } from "@/lib/review/rules";
import { getReviewStatus } from "@/lib/review/status";
import { REVIEW_SETUP_MESSAGE } from "@/lib/review/store";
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
  const review = await getReviewStatus({
    seriesId: input.seriesId,
    episodeId: input.episodeId,
    exportId: film.id,
    chosen: await listChosenClips(input.episodeId),
    only: input.only,
  });
  if (!review) return { error: REVIEW_SETUP_MESSAGE };
  const { redo } = review;
  const summary = {
    exec_note: review.exec,
    notes: review.notes
      .filter((note) => note.status === "open" && (!input.only?.length || input.only.includes(note.number)))
      .map((note) => ({
        number: note.number,
        time: timecode(note.at),
        from: note.author === "exec" ? "Exec note" : "user",
        topic: note.topic,
        shot: note.shot,
        note: note.body,
        fix: note.fix,
        changes: note.target,
      })),
    redo: redo && {
      note_numbers: redo.numbers,
      remakes_shots: redo.shots,
      new_music: redo.music,
      music_volume: redo.volume,
      price: formatUsd(redo.usd),
      possible_extra: redo.maybeUsd > 0 ? `${formatUsd(redo.maybeUsd)}, only if the music must be made again` : null,
      problems: redo.problems,
    },
  };
  if (!input.start) return summary;
  if (!redo) return { error: "There are no open notes that ask for a change." };
  if (!priceWasShown(input.lastReply, formatUsd(redo.usd))) {
    return { ...summary, started: false, next: "Show the user this exact price, ask if you should go ahead, and stop." };
  }
  await startRedo({ ...input, approvedUsd: redo.usd });
  after(() => runVideoJobs({ budgetMs: 150_000 }));
  revalidatePath(`/series/${input.seriesId}/episodes/${input.episodeId}`);
  return { started: true, note_numbers: redo.numbers, remakes_shots: redo.shots, price: formatUsd(redo.usd) };
}
