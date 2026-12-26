import type { RunStatus } from "@/lib/episode-runs/decide";
import type { ReviewStatus } from "@/lib/review/rules";

/** What the episode page needs to show one clear next step. */
export type MakeStatus = {
  /** Changes with every release, so a page left open can tell it is old. */
  version: string;
  /** This is one version of an ad, so the page says "ad". */
  ad?: boolean;
  run: { status: RunStatus; message: string | null; createdAt: string } | null;
  joining: boolean;
  /** What the final step is doing right now. */
  finishing: "edit" | "sound" | "mixing" | null;
  joinError: string | null;
  film: { id: string; watchUrl: string; downloadUrl: string; outdated: boolean; note: string | null } | null;
  shots: number;
  finished: number;
  running: number;
  seconds: number;
  /** Clips, edit, music, room sound and quality checks. */
  /** Prices here are in the viewer's unit: dollars for admins, credits for customers. */
  cost: number;
  /** Only spent if a clip fails its quality check. */
  remakeCost: number;
  /** Customers never pay for a clip our own check turned down. */
  freeRemakes: boolean;
  /** Quality checks for the clips in use. */
  checks: { checking: number; done: number; remaking: string[]; notes: Array<{ title: string; problems: string[] }> };
  /** Timecoded notes on the newest film. Null before there is one, or before the database update. */
  review: ReviewStatus | null;
  problems: Array<{ title: string; reason: string }>;
  pictures: {
    cost: number;
    items: Array<{ name: string; kind: "person" | "place"; busy: boolean; failed: string | null }>;
  };
};

/** The same words for an episode and an ad. */
export const adWords = (text: string, ad: boolean | undefined) =>
  ad ? text.replace(/\ban episode\b/g, "an ad").replace(/\bepisode\b/g, "ad").replace(/\bEpisode\b/g, "Ad") : text;

export type NextStep =
  | "empty"
  | "making"
  | "joining"
  | "pictures-busy"
  | "pictures"
  | "make"
  | "update"
  | "noting"
  | "done";

export function nextStep(status: MakeStatus): NextStep {
  if (!status.shots) return "empty";
  if (status.run?.status === "making") return "making";
  if (status.joining || status.run?.status === "joining") return "joining";
  const unfinished = status.shots - status.finished;
  if (unfinished > 0 && status.pictures.items.length) {
    return status.pictures.items.some((item) => item.busy) ? "pictures-busy" : "pictures";
  }
  if (unfinished > 0) return "make";
  if (!status.film) return "make";
  if (status.film.outdated) return "update";
  return status.review?.exec === "checking" ? "noting" : "done";
}
