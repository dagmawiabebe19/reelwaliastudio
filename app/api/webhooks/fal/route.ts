import { after, NextResponse } from "next/server";
import { verifyFalWebhook } from "@/lib/fal/webhook";
import { checkVideoJob } from "@/lib/video-jobs";
import { findVideoJob } from "@/lib/video-jobs/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * fal says a job ended. The message is only a nudge: we ask fal for the result with our
 * own key, and the database lets just one run finish a job, so repeats do nothing.
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  if (!(await verifyFalWebhook(request.headers, rawBody))) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let requestId: string | undefined;
  try {
    requestId = (JSON.parse(rawBody) as { request_id?: string }).request_id;
  } catch {
    // handled below
  }
  if (!requestId) return NextResponse.json({ error: "Missing request_id" }, { status: 400 });

  const job = await findVideoJob("provider_job_id", requestId);
  if (!job) {
    // Either not ours, or fal finished before we saved its ID. fal delivers again after an error.
    return NextResponse.json({ error: "Unknown job" }, { status: 404 });
  }

  after(async () => {
    const latest = await findVideoJob("id", job.id);
    if (latest) await checkVideoJob(latest);
  });
  return NextResponse.json({ ok: true });
}
