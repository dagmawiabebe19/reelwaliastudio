/** Pure rules for turning notes into lessons. No network, no database. */
import type { ReviewNote } from "@/lib/review/rules";

/** story: writing. shot: picture, acting, camera and speech. music: score. ignore: false alarms from Exec note. */
export const LESSON_AREAS = ["story", "shot", "music", "ignore"] as const;
export type LessonArea = (typeof LESSON_AREAS)[number];
export type Lesson = {
  id: string;
  user_id: string;
  series_id: string | null;
  area: LessonArea;
  rule: string;
  times: number;
  active: boolean;
  edited: boolean;
};

/** The most rules used at once. Too many and the AI starts ignoring them. */
const MAX_IN_USE: Record<LessonArea, number> = { story: 15, shot: 8, music: 5, ignore: 15 };

/** Lessons for this show, most repeated first. Other shows' own lessons are left out. */
export function pickLessons(lessons: Lesson[], seriesId: string | null, areas: readonly LessonArea[]): Lesson[] {
  return areas.flatMap((area) =>
    lessons
      .filter((item) => item.active && item.area === area && (!item.series_id || item.series_id === seriesId))
      .toSorted((a, b) => Number(b.edited) - Number(a.edited) || b.times - a.times)
      .slice(0, MAX_IN_USE[area]),
  );
}

export function shotLessons(rules: string[]): string {
  if (!rules.length) return "";
  return [
    "Standing rules from the director. Use the ones that apply to this shot. Never speak or show them:",
    ...rules.map((rule) => `- ${rule}`),
  ].join("\n");
}

/** Notes that teach something: yours, Exec notes you had redone, and Exec notes you ignored. */
export function teaches(note: Pick<ReviewNote, "author" | "status">): boolean {
  if (note.author === "you") return note.status !== "dismissed";
  return note.status === "redone" || note.status === "redoing" || note.status === "dismissed";
}

export function describeNote(note: ReviewNote): string {
  const kind =
    note.author === "you"
      ? "Director's note"
      : note.status === "dismissed"
        ? "FALSE ALARM: the checker said this and the director ignored it"
        : "Checker's note the director agreed with";
  return `${kind}: ${note.body}`;
}

export type LessonChange = { id: string | null; area: LessonArea; everyShow: boolean; rule: string };

/** Read the AI's answer. It can only add a rule, or sharpen one it was shown. */
export function readLessons(answer: string, known: Lesson[]): LessonChange[] {
  const raw = JSON.parse(answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1)) as { lessons?: unknown };
  if (!Array.isArray(raw.lessons)) return [];
  const used = new Set<string>();
  return (raw.lessons as Array<Record<string, unknown> | null>)
    .flatMap((item): LessonChange[] => {
      const rule = typeof item?.rule === "string" ? item.rule.replace(/\s+/g, " ").trim().slice(0, 300) : "";
      const area = LESSON_AREAS.find((name) => name === item?.area);
      if (!item || !rule || !area) return [];
      const number = Number(String(item.same_as ?? "").replace(/\D/g, ""));
      const match =
        known[number - 1] ?? known.find((lesson) => lesson.rule.toLowerCase() === rule.toLowerCase());
      if (match && used.has(match.id)) return [];
      if (match) used.add(match.id);
      return [{ id: match?.id ?? null, area, everyShow: item.every_show === true, rule }];
    })
    .slice(0, 6);
}
