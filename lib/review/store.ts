import "server-only";

import { isMissingTable } from "@/lib/credits/limits";
import type { FoundNote, NoteTarget, PlacedShot, ReviewNote } from "@/lib/review/rules";
import { shotAt } from "@/lib/review/rules";
import { createAdminClient } from "@/lib/supabase/admin";

export const REVIEW_SETUP_MESSAGE =
  "Notes need a database update first. Run supabase/migrations/030_review_notes.sql in the Supabase SQL Editor.";

export type FilmReview = {
  export_id: string;
  episode_id: string;
  user_id: string;
  status: "waiting" | "checking" | "done" | "skipped";
  claimed_at: string | null;
};
type DbError = { message: string; code?: string } | null;

function check(error: DbError): void {
  if (error) throw new Error(isMissingTable(error) ? REVIEW_SETUP_MESSAGE : error.message);
}

/** False until the migration has run. Everything else in the Studio still works. */
export async function reviewsReady(): Promise<boolean> {
  const results = await Promise.all([
    createAdminClient().from("film_reviews").select("export_id").limit(1),
    createAdminClient().from("review_notes").select("id").limit(1),
    createAdminClient().from("studio_lessons").select("id").limit(1),
  ]);
  const error = results.find((result) => result.error)?.error;
  if (!error) return true;
  if (isMissingTable(error)) return false;
  throw new Error(error.message);
}

export async function getReview(exportId: string): Promise<FilmReview | null> {
  const { data, error } = await createAdminClient()
    .from("film_reviews")
    .select("*")
    .eq("export_id", exportId)
    .maybeSingle();
  check(error);
  return data as FilmReview | null;
}

/** Ask Exec note to watch this film once it is ready. Safe to call twice. */
export async function queueReview(input: { exportId: string; episodeId: string; userId: string }): Promise<void> {
  const { error } = await createAdminClient()
    .from("film_reviews")
    .upsert(
      { export_id: input.exportId, episode_id: input.episodeId, user_id: input.userId },
      { onConflict: "export_id", ignoreDuplicates: true },
    );
  if (error && !isMissingTable(error)) throw new Error(error.message);
}

/** Try again after a review that didn't finish. */
export async function requeueReview(exportId: string): Promise<void> {
  const { error } = await createAdminClient()
    .from("film_reviews")
    .update({ status: "waiting", claimed_at: null })
    .eq("export_id", exportId)
    .in("status", ["skipped", "checking"]);
  check(error);
}

export async function listNotes(episodeId: string): Promise<ReviewNote[]> {
  const { data, error } = await createAdminClient()
    .from("review_notes")
    .select("*")
    .eq("episode_id", episodeId)
    .order("at_seconds")
    .order("number");
  check(error);
  return ((data ?? []) as ReviewNote[]).map((note) => ({
    ...note,
    at_seconds: Number(note.at_seconds),
    shot_seconds: Number(note.shot_seconds),
  }));
}

export async function addNotes(input: {
  episodeId: string;
  exportId: string;
  author: "you" | "exec";
  shots: PlacedShot[];
  notes: FoundNote[];
}): Promise<void> {
  if (!input.notes.length) return;
  const db = createAdminClient();
  // Two notes saved at the same moment could pick the same number, so try again.
  for (let attempt = 0; ; attempt++) {
    const { data: last, error: lastError } = await db
      .from("review_notes")
      .select("number")
      .eq("episode_id", input.episodeId)
      .order("number", { ascending: false })
      .limit(1)
      .maybeSingle();
    check(lastError);
    const first = Number(last?.number ?? 0) + 1;
    const { error } = await db.from("review_notes").insert(
      input.notes.map((note, index) => {
        const shot = shotAt(input.shots, note.at);
        return {
          episode_id: input.episodeId,
          export_id: input.exportId,
          scene_id: shot?.sceneId ?? null,
          number: first + index,
          author: input.author,
          at_seconds: note.at,
          shot_seconds: shot ? Math.max(0, note.at - shot.start) : 0,
          body: note.body,
          fix: note.fix,
          target: note.target,
          topic: note.topic ?? null,
        };
      }),
    );
    if (error?.code === "23505" && attempt < 3) continue;
    check(error);
    return;
  }
}

/** Exec note watched a newer version, so what it said about older ones no longer counts. */
export async function dropOldExecNotes(episodeId: string, exportId: string): Promise<void> {
  const { error } = await createAdminClient()
    .from("review_notes")
    .delete()
    .eq("episode_id", episodeId)
    .eq("author", "exec")
    .eq("status", "open")
    .neq("export_id", exportId);
  check(error);
}

/** Only notes that aren't being used by a redo can change. */
export async function changeNote(
  episodeId: string,
  noteId: string,
  patch: { body?: string; fix?: null; target?: NoteTarget; status?: "open" | "dismissed" },
): Promise<void> {
  const { data, error } = await createAdminClient()
    .from("review_notes")
    .update(patch)
    .eq("id", noteId)
    .eq("episode_id", episodeId)
    .neq("status", "redoing")
    .select("id");
  check(error);
  if (!data?.length) throw new Error("This note is being used by a redo right now.");
}

/** Only your own notes can be deleted. Exec notes are ignored instead, so the Studio learns from it. */
export async function deleteNote(episodeId: string, noteId: string): Promise<void> {
  const { data, error } = await createAdminClient()
    .from("review_notes")
    .delete()
    .eq("id", noteId)
    .eq("episode_id", episodeId)
    .eq("author", "you")
    .neq("status", "redoing")
    .select("id");
  check(error);
  if (!data?.length) throw new Error("This note can't be deleted right now.");
}

export async function claimNotes(runId: string, noteIds: string[]): Promise<void> {
  const { data, error } = await createAdminClient()
    .from("review_notes")
    .update({ status: "redoing", run_id: runId })
    .in("id", noteIds)
    .eq("status", "open")
    .select("id");
  check(error);
  if (data?.length !== noteIds.length) throw new Error("Your notes changed. Check them and try again.");
}

/** Finish the notes a redo was using. Notes it could not act on go back to open. */
export async function settleNotes(
  runId: string,
  to: "redone" | "open",
  only: { target?: NoteTarget; sceneIds?: string[] } = {},
): Promise<void> {
  if (only.sceneIds && !only.sceneIds.length) return;
  let query = createAdminClient()
    .from("review_notes")
    .update({ status: to })
    .eq("run_id", runId)
    .eq("status", "redoing");
  if (only.target) query = query.eq("target", only.target);
  if (only.sceneIds) query = query.in("scene_id", only.sceneIds);
  const { error } = await query;
  if (error && !isMissingTable(error)) throw new Error(error.message);
}

/** Music notes the redo in progress has to follow. */
export async function musicNotesInUse(episodeId: string): Promise<ReviewNote[]> {
  const { data, error } = await createAdminClient()
    .from("review_notes")
    .select("*")
    .eq("episode_id", episodeId)
    .eq("status", "redoing")
    .in("target", ["music", "quieter", "louder"]);
  if (error && isMissingTable(error)) return [];
  check(error);
  return (data ?? []) as ReviewNote[];
}
