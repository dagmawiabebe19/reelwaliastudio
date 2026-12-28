import type { EpisodePlan } from "@/lib/episode-plan/plan";
import type { Script } from "@/lib/episode-plan/screenplay";
import type { ScriptTest } from "@/lib/writer/screen";
import type { ReaderNote, SeasonStory } from "@/lib/writer/story";

/** Work in progress, kept in this browser tab. Plans cost money, so they survive a refresh. */
export type Draft = {
  showTitle: string;
  film: boolean;
  anime: boolean;
  source: string;
  /** The uploaded screenplay. When set, `source` is only notes about it. */
  script: Script | null;
  /** The season story the script is written from. Null until ReelWalia Writer has written one. */
  story: SeasonStory | null;
  /** What was fixed after a separate reader read the season. Null when nobody has read it. */
  readerNotes: ReaderNote[] | null;
  /** The way of telling the episode that was picked. */
  approach: string;
  plan: EpisodePlan | null;
  /** The last test of this script. */
  test: ScriptTest | null;
  /** What the rewrites changed. Null when the check hasn't run. */
  fixes: string[] | null;
};

export const EMPTY_DRAFT: Draft = { showTitle: "", film: false, anime: false, source: "", script: null, story: null, readerNotes: null, approach: "", plan: null, test: null, fixes: null };
/** Set by Home so the next page starts writing. Removed before it starts, so it runs once. */
const START_KEY = "reelwalia-start-writing";
export const draftKey = (showId: string | null) =>
  showId ? `reelwalia-new-episode:${showId}` : "reelwalia-new-series";

export function readDraft(showId: string | null): Draft | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(draftKey(showId)) ?? "null") as Draft | null;
    if (!saved || (saved.plan && (!saved.plan.bible || !saved.plan.adaptation))) return null;
    return saved.source || saved.showTitle || saved.script || saved.story || saved.plan ? { ...EMPTY_DRAFT, ...saved } : null;
  } catch {
    return null;
  }
}
export function saveDraft(showId: string | null, draft: Draft): void {
  try {
    sessionStorage.setItem(draftKey(showId), JSON.stringify(draft));
  } catch {
    // Storage is full or blocked. The page still works.
  }
}
export const clearDraft = (showId: string | null) => sessionStorage.removeItem(draftKey(showId));
export const askToStart = () => sessionStorage.setItem(START_KEY, String(Date.now()));
export function takeStart(): boolean {
  // Only right after the click, so an old one can never start paid writing later.
  const start = Date.now() - Number(sessionStorage.getItem(START_KEY) ?? 0) < 60_000;
  sessionStorage.removeItem(START_KEY);
  return start;
}
