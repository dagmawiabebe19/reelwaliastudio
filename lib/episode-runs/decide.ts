/** Pure rules for "Make episode". No database, no network. */
export type RunItem = {
  sceneId: string;
  title: string;
  takeId: string | null;
  retried: boolean;
  /** Made again because the first clip failed the quality check. At most once. */
  remade?: boolean;
  remadeUsd?: number;
  /** The first clip, kept in case the remake is no better. */
  fallbackTakeId?: string | null;
  /** Nothing more will change this clip in this run, so the next shot can start from it. */
  settled?: boolean;
  error?: string | null;
  /** The clip this redo replaces. It goes back in if the redo can't be made. */
  redoOf?: string | null;
  redoFailed?: string;
};

export type RunStatus = "making" | "joining" | "done" | "attention";

export type EpisodeRun = {
  id: string;
  episode_id: string;
  series_id: string;
  user_id: string;
  status: RunStatus;
  items: RunItem[];
  estimate_usd: number;
  /** Approved extra for remaking clips that fail the quality check. */
  remake_usd?: number;
  export_id: string | null;
  message: string | null;
  created_at: string;
};

export type ItemState = "waiting" | "ready" | "retry" | "failed";

/**
 * Only retry when the provider clearly failed. Never when the first try may still be
 * running (and billing), or when trying again would give the same answer.
 */
const NO_RETRY =
  /may (still )?be running|check there|cancelled|24 hours|polic|moderat|sensitive|inappropriate|inspection|unsafe|denied|not (activated|authorized|enabled)|unauthorized|forbidden|api key|quota|balance|arrear|credits|limit|reference .*missing/i;

export function canRetry(message: string | null | undefined): boolean {
  return !NO_RETRY.test(message ?? "");
}

export function decideItem(
  item: RunItem,
  take: { status: string; error_message: string | null } | null,
  job: { state: string; last_error: string | null } | null,
): { state: ItemState; error?: string } {
  if (!item.takeId) return { state: "failed", error: item.error ?? "This clip never started." };
  if (!take) return { state: "failed", error: "This clip was deleted before the episode was joined." };
  if (take.status === "ready") return { state: "ready" };
  if (job && !["succeeded", "failed"].includes(job.state)) return { state: "waiting" };
  const error = job?.last_error ?? take.error_message ?? "The video service could not make this clip.";
  if (job?.state === "failed" && !item.retried && canRetry(error)) return { state: "retry", error };
  return { state: "failed", error };
}

/** A redo that failed goes back to the clip it was replacing. Returns false when there is none. */
export function keepOldVersion(item: RunItem, error: string | undefined): boolean {
  if (!item.redoOf || item.redoFailed) return false;
  Object.assign(item, {
    takeId: item.redoOf,
    redoFailed: error ?? "This clip could not be made.",
    remade: true,
    fallbackTakeId: null,
  });
  return true;
}

/** Shown on a finished redo when some shots kept the old version. */
export function keptMessage(items: RunItem[]): string | null {
  const kept = items.filter((item) => item.redoFailed);
  if (!kept.length) return null;
  return `The rest is new, but these kept the old version, and their notes are still open. ${kept
    .map((item) => `${item.title}: ${item.redoFailed}`)
    .join(" ")}`;
}

export function attentionMessage(failed: Array<{ title: string; error?: string }>): string {
  const list = failed.map((shot) => `${shot.title}: ${shot.error ?? "failed"}`).join(" ");
  return failed.length === 1
    ? `One clip could not be made. ${list}`
    : `${failed.length} clips could not be made. ${list}`;
}
