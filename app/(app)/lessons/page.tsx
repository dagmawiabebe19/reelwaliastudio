import { LessonRow } from "@/components/lessons/LessonRow";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/lib/auth/getUser";
import type { LessonArea } from "@/lib/review/learn-rules";
import { listLessons } from "@/lib/review/lessons";
import { createClient } from "@/lib/supabase/server";

const AREAS: Array<[LessonArea, string]> = [
  ["story", "Story and dialogue"],
  ["shot", "Picture, costume and acting"],
  ["music", "Music"],
  ["ignore", "Things Exec note should not flag"],
];

export default async function LessonsPage() {
  const user = await requireUser();
  const lessons = await listLessons(user.id);
  const showIds = [...new Set(lessons.flatMap((lesson) => lesson.series_id ?? []))];
  const { data: shows } = showIds.length
    ? await (await createClient()).from("series").select("id, title").in("id", showIds)
    : { data: [] };
  const titles = new Map((shows ?? []).map((show) => [show.id as string, show.title as string]));

  return (
    <div className="max-w-2xl space-y-8">
      <PageHeader title="Lessons" />
      <p className="text-sm text-muted">
        What the Studio has learned from your notes. It follows these every time it writes, films, scores and checks an
        episode.
      </p>
      {lessons.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface p-4 text-sm text-foreground">
          Nothing yet. Add notes to a finished episode, and lessons show up here soon after.
        </p>
      ) : null}
      {AREAS.map(([area, label]) => {
        const rows = lessons.filter((lesson) => lesson.area === area);
        return rows.length ? (
          <section key={area}>
            <h2 className="mb-3 text-base font-semibold text-foreground">{label}</h2>
            <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
              {rows.map((lesson) => (
                <LessonRow
                  key={lesson.id}
                  id={lesson.id}
                  rule={lesson.rule}
                  active={lesson.active}
                  about={`${lesson.series_id ? (titles.get(lesson.series_id) ?? "One show") : "Every show"} · from ${lesson.times} ${lesson.times === 1 ? "note" : "notes"}`}
                />
              ))}
            </ul>
          </section>
        ) : null;
      })}
    </div>
  );
}
