import { NextResponse } from "next/server";
import { cronProblem } from "@/lib/auth/cron";
import { checkNewClips } from "@/lib/film/check-clip";
import { reviewFilms } from "@/lib/film/exec-note";
import { advanceFilms } from "@/lib/film/finish";
import { linkShots } from "@/lib/film/link-shots";
import { learnFromNotes } from "@/lib/review/learn";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Checks new clips, links continuous shots, finishes joined episodes, runs Exec note and learns from notes. The only route that carries the video editor. */
export async function GET(request: Request) {
  const problem = cronProblem(request);
  if (problem) return problem;
  const started = Date.now();
  const results = await Promise.allSettled([
    checkNewClips(started + 120_000),
    linkShots(started + 120_000),
    // A mix can take a few minutes, so none starts late in the run.
    advanceFilms(started + 45_000),
    reviewFilms(started + 45_000),
    learnFromNotes(started + 120_000),
  ]);
  for (const result of results) {
    if (result.status === "rejected") console.error("[film] run failed", result.reason);
  }
  return NextResponse.json({ ok: true });
}
