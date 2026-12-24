import "server-only";

import { isMissingTable } from "@/lib/credits/limits";
import { pickLessons, type Lesson, type LessonArea } from "@/lib/review/learn-rules";
import { REVIEW_SETUP_MESSAGE } from "@/lib/review/store";
import { createAdminClient } from "@/lib/supabase/admin";

export async function listLessons(userId: string): Promise<Lesson[]> {
  const { data, error } = await createAdminClient()
    .from("studio_lessons")
    .select("*")
    .eq("user_id", userId)
    .order("times", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(300);
  if (error && isMissingTable(error)) return [];
  if (error) throw new Error(error.message);
  return (data ?? []) as Lesson[];
}

/** Rules to follow for this show. Learning must never stop an episode, so a problem here means no rules. */
export async function lessonRules(
  userId: string,
  seriesId: string | null,
  areas: readonly LessonArea[],
): Promise<string[]> {
  try {
    return pickLessons(await listLessons(userId), seriesId, areas).map((lesson) => lesson.rule);
  } catch (error) {
    console.error("[lessons] could not be read", error);
    return [];
  }
}

export async function changeLesson(
  userId: string,
  lessonId: string,
  patch: { rule?: string; active?: boolean; edited?: true } | "delete",
): Promise<void> {
  const table = createAdminClient().from("studio_lessons");
  const query = patch === "delete" ? table.delete() : table.update(patch);
  const { error } = await query.eq("id", lessonId).eq("user_id", userId);
  if (error) throw new Error(isMissingTable(error) ? REVIEW_SETUP_MESSAGE : error.message);
}
