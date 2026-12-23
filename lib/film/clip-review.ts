/** Pure rules for the clip quality check. No network, no database. */
export type ClipCheck = {
  take_id: string;
  status: "checking" | "done" | "skipped";
  serious: boolean;
  problems: string[];
  fix: string | null;
  created_at: string;
};

/** Typical price of looking at one clip. */
export const CHECK_USD = 0.03;
const MINUTE = 60_000;

/** The most a run may spend making weak clips again: one clip, or a quarter of the episode. */
export function remakeAllowanceUsd(clipUsd: number[]): number {
  if (!clipUsd.length) return 0;
  return Math.max(...clipUsd, clipUsd.reduce((sum, usd) => sum + usd, 0) * 0.25);
}

/** Quality never blocks an episode: no answer in time means carry on. */
export function reviewClip(input: {
  check: ClipCheck | null;
  readyAt: string;
  now: number;
  remade: boolean;
  allowanceLeftUsd: number;
  clipUsd: number;
}): "wait" | "accept" | "remake" {
  const { check, now } = input;
  if (!check) return now - Date.parse(input.readyAt) > 15 * MINUTE ? "accept" : "wait";
  if (check.status === "checking") {
    return now - Date.parse(check.created_at) > 10 * MINUTE ? "accept" : "wait";
  }
  if (check.status === "skipped" || !check.serious || input.remade) return "accept";
  return input.clipUsd <= input.allowanceLeftUsd + 0.005 ? "remake" : "accept";
}

const score = (check: ClipCheck | null) =>
  check?.status === "done" ? (check.serious ? 100 : 0) + check.problems.length : 50;

/** True when the first clip was better than its remake. */
export function keepFirst(first: ClipCheck | null, remake: ClipCheck | null): boolean {
  return score(first) < score(remake);
}

/** Read the AI's answer. Anything unclear counts as no problem found. */
export function readReview(answer: string): { serious: boolean; problems: string[]; fix: string | null } {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  const raw = JSON.parse(answer.slice(start, end + 1)) as Record<string, unknown>;
  const problems = (Array.isArray(raw.problems) ? raw.problems : [])
    .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
    .map((item) => item.trim().slice(0, 200))
    .slice(0, 5);
  return {
    serious: raw.serious === true && problems.length > 0,
    problems,
    fix: typeof raw.fix === "string" && raw.fix.trim() ? raw.fix.trim().slice(0, 400) : null,
  };
}
