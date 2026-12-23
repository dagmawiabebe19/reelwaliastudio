import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runVideoJobs } from "@/lib/video-jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Vercel calls this every minute with CRON_SECRET (see vercel.json). */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 503 });
  }
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  await runVideoJobs({ budgetMs: 150_000 });
  return NextResponse.json({ ok: true });
}
