import { NextResponse } from "next/server";
import { cronProblem } from "@/lib/auth/cron";
import { runVideoJobs } from "@/lib/video-jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Vercel calls this every minute with CRON_SECRET (see vercel.json). */
export async function GET(request: Request) {
  const problem = cronProblem(request);
  if (problem) return problem;
  await runVideoJobs({ budgetMs: 150_000 });
  return NextResponse.json({ ok: true });
}
