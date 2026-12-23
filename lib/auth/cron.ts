import "server-only";

import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

/** Vercel calls scheduled routes with CRON_SECRET. Returns the refusal, or null if it matches. */
export function cronProblem(request: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 503 });
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}
