"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { getActiveUserId } from "@/lib/auth/getUser";
import { formatActionError } from "@/lib/credits/action-result";
import { assertWithinLimits } from "@/lib/credits/limits";
import { verifyEpisodeOwnership } from "@/lib/db/audio-lines";
import { getLatestEpisodeExport } from "@/lib/db/episode-exports";
import { getEpisode } from "@/lib/db/episodes";
import { filmShots } from "@/lib/film/film-shots";
import { checkRateLimit } from "@/lib/rate-limit";
import { startRedo } from "@/lib/review/redo";
import { EXEC_NOTE_USD, guessTarget, NOTE_TARGETS, type NoteTarget } from "@/lib/review/rules";
import { addNotes, changeNote, deleteNote, getReview, queueReview, requeueReview } from "@/lib/review/store";
import { parseUuid } from "@/lib/validation/uuid";
import { runVideoJobs } from "@/lib/video-jobs";

async function open(episodeId: string, action: string, perMinute: number) {
  const userId = await getActiveUserId();
  parseUuid(episodeId, "episodeId");
  await verifyEpisodeOwnership(episodeId);
  const episode = await getEpisode(episodeId);
  if (!episode) throw new Error("Episode not found.");
  if (!checkRateLimit(`${action}:${userId}`, perMinute, 60_000).ok) {
    throw new Error("Too many requests. Wait a minute and try again.");
  }
  return { userId, seriesId: episode.series_id };
}

const cleanBody = (value: unknown) => {
  const body = typeof value === "string" ? value.trim().slice(0, 1000) : "";
  if (!body) throw new Error("Type your note first.");
  return body;
};

const isTarget = (value: unknown) => value === "auto" || NOTE_TARGETS.some((target) => target === value);

export async function addNoteAction(input: {
  episodeId: string;
  exportId: string;
  at: number;
  body: string;
  /** "auto" lets the Studio decide from your words. */
  target: NoteTarget | "auto";
}) {
  try {
    await open(input.episodeId, "review-note", 60);
    const body = cleanBody(input.body);
    if (!Number.isFinite(input.at) || input.at < 0 || input.at > 36_000 || !isTarget(input.target)) {
      return { error: "Check the note and try again." };
    }
    const film = await getLatestEpisodeExport(input.episodeId);
    if (film?.id !== input.exportId || film.status !== "ready") {
      return { error: "There is a newer version of this episode. Close this and open it again." };
    }
    const shots = await filmShots(film.id);
    await addNotes({
      episodeId: input.episodeId,
      exportId: film.id,
      author: "you",
      shots,
      notes: [{ at: input.at, body, fix: null, target: input.target === "auto" ? guessTarget(body) : input.target }],
    });
    return { success: true as const };
  } catch (error) {
    return formatActionError(error, "The note could not be saved.");
  }
}

export async function changeNoteAction(input: {
  episodeId: string;
  noteId: string;
  change: { body: string; target: NoteTarget } | "dismiss" | "reopen" | "delete";
}) {
  try {
    await open(input.episodeId, "review-note", 60);
    parseUuid(input.noteId, "noteId");
    const { change } = input;
    if (change === "delete") await deleteNote(input.episodeId, input.noteId);
    else {
      if (typeof change === "object" && !NOTE_TARGETS.includes(change.target)) {
        return { error: "Check the note and try again." };
      }
      await changeNote(
        input.episodeId,
        input.noteId,
        change === "dismiss"
          ? { status: "dismissed" }
          : change === "reopen"
            ? { status: "open" }
            : // Your words replace the suggested fix.
              { body: cleanBody(change.body), fix: null, target: change.target },
      );
    }
    return { success: true as const };
  } catch (error) {
    return formatActionError(error, "The note could not be changed.");
  }
}

/** For episodes finished before Exec note existed, or when it could not finish. Costs EXEC_NOTE_USD. */
export async function runExecNoteAction(episodeId: string) {
  try {
    const { userId } = await open(episodeId, "exec-note", 3);
    const film = await getLatestEpisodeExport(episodeId);
    if (film?.status !== "ready") return { error: "Finish the episode first." };
    await assertWithinLimits({ userId, episodeId, addUsd: EXEC_NOTE_USD });
    if (await getReview(film.id)) await requeueReview(film.id);
    else await queueReview({ exportId: film.id, episodeId, userId });
    return { success: true as const };
  } catch (error) {
    return formatActionError(error, "Exec note could not start.");
  }
}

/** Remake what the open notes ask for, at the price shown. */
export async function redoFromNotesAction(input: { episodeId: string; approvedUsd: number }) {
  try {
    const { userId, seriesId } = await open(input.episodeId, "redo-notes", 6);
    if (!Number.isFinite(input.approvedUsd) || input.approvedUsd < 0) {
      return { error: "Check the price and try again." };
    }
    await startRedo({ episodeId: input.episodeId, approvedUsd: input.approvedUsd, seriesId, userId });
    after(() => runVideoJobs({ budgetMs: 150_000 }));
    revalidatePath(`/series/${seriesId}/episodes/${input.episodeId}`);
    return { success: true as const };
  } catch (error) {
    return formatActionError(error, "The redo could not start.");
  }
}
