import type { RunStatus } from "@/lib/episode-runs/decide";

/** What the episode page needs to show one clear next step. */
export type MakeStatus = {
  run: { status: RunStatus; message: string | null; createdAt: string } | null;
  joining: boolean;
  joinError: string | null;
  film: { id: string; watchUrl: string; downloadUrl: string; outdated: boolean } | null;
  shots: number;
  finished: number;
  running: number;
  seconds: number;
  costUsd: number;
  problems: Array<{ title: string; reason: string }>;
  pictures: {
    costUsd: number;
    items: Array<{ name: string; kind: "person" | "place"; busy: boolean; failed: string | null }>;
  };
  month: { usedUsd: number; limitUsd: number };
};

export type NextStep =
  | "empty"
  | "making"
  | "joining"
  | "pictures-busy"
  | "pictures"
  | "make"
  | "update"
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
  return status.film.outdated ? "update" : "done";
}
