import "server-only";

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import type { StoredReference, TakeJobParams } from "@/lib/ai/video/providers/types";
import { withCredits } from "@/lib/credits/meter";
import { copilotTurnCreditsFromUsage, usdToCredits } from "@/lib/credits/pricing";
import type { EpisodeRun } from "@/lib/episode-runs/decide";
import { CHECK_USD, readReview, type ClipCheck } from "@/lib/film/clip-review";
import { ffmpeg, withTempFolder } from "@/lib/film/ffmpeg";
import { inspectArgs, readInspection } from "@/lib/film/ffmpeg-args";
import { BLOCKING_CHECK } from "@/lib/production/blocking";
import { ANIME_CHECK, ANIME_HOLD_SECONDS } from "@/lib/production/anime";
import { probeMp4 } from "@/lib/media/mp4-probe";
import { createAdminClient } from "@/lib/supabase/admin";
import { findVideoJob } from "@/lib/video-jobs/store";

const MODEL = "claude-sonnet-4-6";
const AT_ONCE = 3;

const SYSTEM = `You check AI-made drama clips before they go into an episode. You see reference pictures of the cast and place, then frames from one clip in order, and the shot it was meant to film.

Answer with one JSON object and nothing else:
{"serious": boolean, "problems": [string], "fix": string}

serious is true only when a viewer would notice something plainly wrong:
- a person clearly does not match their reference picture (different face, hair, age or build)
- broken bodies: extra or missing limbs, melted faces or hands in the foreground
- the wrong place, a missing main character, or an extra copy of a character
- the main action of the shot is not there at all
- text, captions, logos or watermarks on the picture

Small differences in light, pose, expression or framing are not serious. Reference pictures show faces, not clothes, so judge clothes only by the shot text. If you are unsure, serious is false.
problems: at most 4, plain words, under 15 words each, only what you can see. Empty if the clip is fine.
fix: one or two sentences telling the video model what to do differently. Empty string if nothing is wrong.`;

async function fetchFile(ref: { bucket: string; storagePath: string }): Promise<Buffer | null> {
  const { data } = await createAdminClient().storage.from(ref.bucket).download(ref.storagePath);
  return data ? Buffer.from(await data.arrayBuffer()) : null;
}

const picture = (data: Buffer): Anthropic.ImageBlockParam => ({
  type: "image",
  source: { type: "base64", media_type: "image/jpeg", data: data.toString("base64") },
});

async function look(input: {
  userId: string;
  takeId: string;
  params: TakeJobParams;
  frames: Buffer[];
  references: Array<{ label: string; data: Buffer }>;
  /** The last frame of the shot this one carries on from. */
  before: Buffer | null;
}) {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return null;
  const ask = async () => {
    const response = await new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 }).messages.create({
      model: MODEL,
      max_tokens: 500,
      system: SYSTEM + (input.params.anime ? ANIME_CHECK : "") + (input.before ? BLOCKING_CHECK : ""),
      messages: [
        {
          role: "user",
          content: [
            ...input.references.flatMap(({ label, data }) => [
              { type: "text" as const, text: `Reference: ${label}` },
              picture(data),
            ]),
            ...(input.before
              ? [{ type: "text" as const, text: "The last frame of the shot before:" }, picture(input.before)]
              : []),
            { type: "text" as const, text: "Frames from the clip, in order:" },
            ...input.frames.map(picture),
            { type: "text" as const, text: `The shot:\n<shot>\n${input.params.prompt.slice(0, 4000)}\n</shot>` },
          ],
        },
      ],
    });
    return {
      result: response.content.map((block) => (block.type === "text" ? block.text : "")).join(""),
      actualCredits: Math.max(1, copilotTurnCreditsFromUsage(MODEL, response.usage)),
    };
  };
  // A free remake gets a free check.
  if (input.params.free) return readReview((await ask()).result);
  const answer = await withCredits(
    input.userId,
    usdToCredits(CHECK_USD * 1.5),
    `clip-check:${input.takeId}`,
    ask,
    undefined,
    { db: createAdminClient() },
  );
  return readReview(answer);
}

/** Measures the file, then looks at it. Never throws for a bad clip, only for a broken check. */
async function inspect(
  userId: string,
  takeId: string,
  params: TakeJobParams,
  clip: { bucket: string; storagePath: string },
): Promise<Pick<ClipCheck, "serious" | "problems" | "fix">> {
  const video = await fetchFile(clip);
  if (!video) throw new Error("The clip is missing from storage.");
  return withTempFolder(async (folder) => {
    const file = path.join(folder, "clip.mp4");
    await writeFile(file, video);
    const info = probeMp4(video);
    const measured = readInspection(await ffmpeg(inspectArgs(file, info.hasAudio)), {
      seconds: params.durationSeconds,
      actualSeconds: info.durationSeconds,
      portrait: params.aspectRatio === "9:16",
      width: info.width,
      height: info.height,
      wantsSound: params.audioMode !== "off",
      hasSound: info.hasAudio,
      ...(params.anime ? { holdSeconds: ANIME_HOLD_SECONDS } : {}),
    });
    // A broken file needs no second opinion.
    if (measured.serious) return { ...measured, fix: null };

    const shrink = async (source: string, name: string, at?: number) => {
      const output = path.join(folder, name);
      await ffmpeg([
        "-y",
        ...(at === undefined ? [] : ["-ss", at.toFixed(2)]),
        "-i",
        source,
        "-frames:v",
        "1",
        "-vf",
        "scale=512:-2",
        "-q:v",
        "4",
        output,
      ]);
      return readFile(output);
    };
    const seconds = info.durationSeconds ?? params.durationSeconds;
    const frames: Buffer[] = [];
    // Drawings drift in the middle of a clip, so anime gets a closer look.
    const moments = params.anime ? [0.04, 0.22, 0.4, 0.58, 0.76, 0.94] : [0.08, 0.36, 0.64, 0.92];
    // A shot that carries on is judged by how it starts.
    if (params.follows?.frame) moments[0] = 0.01;
    for (const [index, part] of moments.entries()) {
      frames.push(await shrink(file, `frame-${index}.jpg`, seconds * part));
    }
    // One picture per person or place is enough to compare.
    const unique = params.references.filter(
      (ref, index, all) => all.findIndex((other) => other.label === ref.label) === index,
    );
    const references: Array<{ label: string; data: Buffer }> = [];
    for (const [index, ref] of unique.slice(0, 5).entries()) {
      const data = await fetchFile(ref as StoredReference);
      if (!data) continue;
      const source = path.join(folder, `ref-${index}`);
      await writeFile(source, data);
      references.push({ label: ref.label, data: await shrink(source, `ref-${index}.jpg`) });
    }
    let before: Buffer | null = null;
    const last = params.follows?.frame && (await fetchFile(params.follows.frame));
    if (last) {
      const source = path.join(folder, "before");
      await writeFile(source, last);
      before = await shrink(source, "before.jpg");
    }
    const seen = await look({ userId, takeId, params, frames, references, before }).catch((error) => {
      console.error("[film] clip could not be looked at", { takeId, error: String(error) });
      return null;
    });
    return {
      serious: seen?.serious ?? false,
      problems: [...(seen?.problems ?? []), ...measured.problems],
      fix: seen?.fix ?? null,
    };
  });
}

async function checkOne(userId: string, takeId: string): Promise<void> {
  const db = createAdminClient();
  // The row is the claim: a clip is looked at, and paid for, once.
  const { error: taken } = await db.from("clip_checks").insert({ take_id: takeId });
  if (taken) {
    if (taken.code !== "23505") throw new Error(taken.message);
    return;
  }
  let result: Partial<ClipCheck> = { status: "skipped" };
  try {
    const [job, { data: take }] = await Promise.all([
      findVideoJob("take_id", takeId),
      db.from("takes").select("assets:asset_id(bucket, storage_path)").eq("id", takeId).single(),
    ]);
    const asset = take?.assets as unknown as { bucket: string; storage_path: string } | null;
    if (job && asset) {
      result = {
        status: "done",
        ...(await inspect(userId, takeId, job.params as TakeJobParams, {
          bucket: asset.bucket,
          storagePath: asset.storage_path,
        })),
      };
    }
  } catch (error) {
    console.error("[film] clip check failed", { takeId, error: String(error) });
  }
  const { error } = await db.from("clip_checks").update(result).eq("take_id", takeId);
  if (error) throw new Error(error.message);
}

/** Check finished clips of episodes being made. Called every minute by /api/cron/film. */
export async function checkNewClips(deadline: number): Promise<void> {
  const db = createAdminClient();
  const { data: runs, error } = await db
    .from("episode_runs")
    .select("user_id, items")
    .eq("status", "making");
  if (error) throw new Error(error.message);
  const owners = new Map<string, string>();
  for (const run of (runs ?? []) as Pick<EpisodeRun, "user_id" | "items">[]) {
    for (const item of run.items) if (item.takeId) owners.set(item.takeId, run.user_id);
  }
  if (!owners.size) return;
  const ids = [...owners.keys()];
  const [ready, checked] = await Promise.all([
    db.from("takes").select("id").in("id", ids).eq("status", "ready"),
    db.from("clip_checks").select("take_id").in("take_id", ids),
  ]);
  if (ready.error || checked.error) throw new Error((ready.error ?? checked.error)!.message);
  const seen = new Set((checked.data ?? []).map((row) => row.take_id as string));
  const todo = (ready.data ?? []).map((row) => row.id as string).filter((id) => !seen.has(id));
  const worker = async () => {
    while (todo.length && Date.now() < deadline) {
      const id = todo.shift()!;
      await checkOne(owners.get(id)!, id).catch((failure) =>
        console.error("[film] clip check failed", { takeId: id, error: String(failure) }),
      );
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
}
