import type { EpisodePlan } from "@/lib/episode-plan/plan";

/** Work in progress, kept in this browser tab. Plans cost money, so they survive a refresh. */
export type Draft = {
  showTitle: string;
  film: boolean;
  source: string;
  plan: EpisodePlan | null;
  /** What the story editor changed. Null when the check hasn't run. */
  fixes: string[] | null;
};

/** Shown wherever the paid writing starts. */
export const WRITING_PRICE = "Writing usually costs 20 to 50 cents. You approve the script before anything else is made.";
export const EMPTY_DRAFT: Draft = { showTitle: "", film: false, source: "", plan: null, fixes: null };
/** Set by Home so the next page starts writing. Removed before it starts, so it runs once. */
const START_KEY = "reelwalia-start-writing";
export const draftKey = (showId: string | null) =>
  showId ? `reelwalia-new-episode:${showId}` : "reelwalia-new-series";

export function readDraft(showId: string | null): Draft | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(draftKey(showId)) ?? "null") as Draft | null;
    if (!saved || (saved.plan && (!saved.plan.bible || !saved.plan.adaptation))) return null;
    return saved.source || saved.plan ? { ...EMPTY_DRAFT, ...saved } : null;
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
