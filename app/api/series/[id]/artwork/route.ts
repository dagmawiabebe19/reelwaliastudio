import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { getArtState, makeArt } from "@/lib/artwork/make";
import { readArtRequest } from "@/lib/artwork/rules";
import { getActiveUserId } from "@/lib/auth/getUser";
import { verifySeriesOwnership } from "@/lib/db/ingredients";
import { parseUuid } from "@/lib/validation/uuid";

export const runtime = "nodejs";
export const maxDuration = 300;

interface RouteParams {
  params: Promise<{ id: string }>;
}

async function open(params: RouteParams["params"]) {
  const userId = await getActiveUserId();
  const seriesId = parseUuid((await params).id, "series");
  await verifySeriesOwnership(seriesId);
  return { userId, seriesId };
}

function failed(error: unknown) {
  const message = error instanceof Error ? error.message : "Something went wrong.";
  console.error("[artwork]", message);
  return NextResponse.json({ error: message }, { status: message === "Not authenticated" ? 401 : 400 });
}

export async function GET(_request: Request, { params }: RouteParams) {
  try {
    return NextResponse.json(await getArtState(await open(params)));
  } catch (error) {
    return failed(error);
  }
}

export async function POST(request: Request, { params }: RouteParams) {
  try {
    const work = await open(params);
    const wanted = readArtRequest(await request.json().catch(() => null));
    if (!wanted) return NextResponse.json({ error: "Unknown request." }, { status: 400 });
    await makeArt(work, wanted);
    revalidatePath(`/series/${work.seriesId}`);
    return NextResponse.json(await getArtState(work));
  } catch (error) {
    return failed(error);
  }
}
