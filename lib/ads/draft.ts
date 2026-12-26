import type { AdPlan } from "@/lib/ads/plan";
import { DEFAULT_COLOR } from "@/lib/ads/settings";
import type { AdBriefInput } from "@/app/(app)/ads/actions";

/** An ad in progress, kept in this browser tab. Scripts cost money, so they survive a refresh. */
export type AdDraft = AdBriefInput & {
  logo: string | null;
  color: string;
  plan: AdPlan | null;
  /** What the check changed. Null when it hasn't run. */
  fixes: string[] | null;
};
export const EMPTY_AD: AdDraft = {
  brief: "", product: "", brand: "", contact: "", seconds: 30, film: false,
  photo: null, logo: null, color: DEFAULT_COLOR, plan: null, fixes: null,
};
const KEY = "reelwalia-new-ad";

export function readAdDraft(): AdDraft | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as AdDraft | null;
    return saved && typeof saved.brief === "string" ? { ...EMPTY_AD, ...saved } : null;
  } catch {
    return null;
  }
}
export function saveAdDraft(draft: AdDraft): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(draft));
  } catch {
    try {
      // Storage is full: the words matter more than the pictures.
      sessionStorage.setItem(KEY, JSON.stringify({ ...draft, photo: null, logo: null }));
    } catch {
      // Storage is blocked. The page still works.
    }
  }
}
export const clearAdDraft = () => sessionStorage.removeItem(KEY);
