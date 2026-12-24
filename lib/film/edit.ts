import "server-only";

import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { STORY_MODEL } from "@/lib/ai/anthropic-models";
import { assertWithinLimits } from "@/lib/credits/limits";
import { withCredits } from "@/lib/credits/meter";
import { copilotTurnUsdFromUsage, usdToCredits, WIZPER_USD_PER_MINUTE } from "@/lib/credits/pricing";
import { spokenWords } from "@/lib/episode-plan/plan";
import {
  EDIT_SCHEMA,
  EDIT_SYSTEM,
  EDIT_USD,
  frameStep,
  readEdit,
  readFootage,
  type FilmCut,
  type Footage,
} from "@/lib/film/edit-rules";
import { ffmpeg, withTempFolder } from "@/lib/film/ffmpeg";
import { footageArgs, readStillTimes, stillsArgs } from "@/lib/film/ffmpeg-args";
import { listen } from "@/lib/film/listen";
import { renderEdit } from "@/lib/film/render-edit";
import type { FilmFinishPlan } from "@/lib/film/sound-plan";
import type { FilmFinish } from "@/lib/film/store";
import { probeMp4 } from "@/lib/media/mp4-probe";
import { createAdminClient } from "@/lib/supabase/admin";

const SPEECH_WAIT_MS = 50_000;
const EDITOR_WAIT_MS = 120_000;

/** Where each clip really starts in the joined film. Clips can be a few frames longer than ordered. */
export function placeClips(plan: FilmFinishPlan, cuts: number[], seconds: number): Footage["clips"] {
  const planned = plan.clipSeconds.reduce((sum, length) => sum + length, 0);
  const scale = planned > 0 ? seconds / planned : 1;
  let at = 0;
  const starts = plan.clipSeconds.map((length, index) => {
    const guess = at * scale;
    at += length;
    if (!index) return 0;
    const near = cuts.filter((cut) => Math.abs(cut - guess) < 0.5);
    return near.sort((a, b) => Math.abs(a - guess) - Math.abs(b - guess))[0] ?? guess;
  });
  return plan.shots!.map((shot, index) => ({
    sceneId: shot.sceneId,
    takeId: shot.takeId,
    title: shot.title,
    start: starts[index],
    end: starts[index + 1] ?? seconds,
  }));
}

const words = (value: string): Anthropic.TextBlockParam => ({ type: "text", text: value });
const range = (span: { start: number; end: number }) => `${span.start.toFixed(1)}-${span.end.toFixed(1)}`;
const list = (title: string, lines: string[]) => (lines.length ? `${title}\n${lines.join("\n")}` : "");

/** Paid, once per film. */
async function askEditor(
  film: FilmFinish,
  content: Anthropic.ContentBlockParam[],
  speechUsd: number,
): Promise<{ answer: string; usd: number }> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new Error("The edit needs ANTHROPIC_API_KEY.");
  await assertWithinLimits({ userId: film.user_id, episodeId: film.episode_id, addUsd: EDIT_USD });
  let usd = 0;
  const answer = await withCredits(
    film.user_id,
    usdToCredits(EDIT_USD * 1.5),
    `film-edit:${film.export_id}`,
    async () => {
      const response = await new Anthropic({ apiKey, maxRetries: 0, timeout: EDITOR_WAIT_MS }).messages.create({
        model: STORY_MODEL,
        // Thinking and the cut list share this.
        max_tokens: 8000,
        output_config: { effort: "medium", format: { type: "json_schema", schema: EDIT_SCHEMA } },
        system: EDIT_SYSTEM,
        messages: [{ role: "user", content }],
      });
      usd = copilotTurnUsdFromUsage(STORY_MODEL, response.usage) + speechUsd;
      return {
        // A cut-off answer is still paid for, so it is reported below instead of thrown here.
        result:
          response.stop_reason === "end_turn"
            ? response.content.map((block) => (block.type === "text" ? block.text : "")).join("")
            : "",
        actualCredits: Math.max(1, usdToCredits(usd)),
      };
    },
    undefined,
    { db: createAdminClient() },
  );
  return { answer, usd };
}

export type EditedFilm = { cut: FilmCut; clips: Footage["clips"]; buffer: Buffer };

/** Watch the joined clips, choose the best moments and cut them together. `paid` is called as soon as money was spent. */
export async function editFilm(film: FilmFinish, paid: (usd: number) => Promise<void>): Promise<EditedFilm> {
  const { plan } = film;
  const brief = plan.brief!;
  const { data } = await createAdminClient().storage.from(film.raw_bucket).download(film.raw_path);
  if (!data) throw new Error("The joined film is missing from storage.");
  const video = Buffer.from(await data.arrayBuffer());
  const info = probeMp4(video);
  if (!info.durationSeconds) throw new Error("The joined film can't be read.");
  const seconds = info.durationSeconds;

  return withTempFolder(async (folder) => {
    const source = path.join(folder, "film.mp4");
    await writeFile(source, video);
    const [heard, measured, stills] = await Promise.all([
      info.hasAudio ? listen(film, SPEECH_WAIT_MS) : null,
      ffmpeg(footageArgs(source, info.hasAudio)),
      ffmpeg(stillsArgs(source, frameStep(seconds), path.join(folder, "still-%03d.jpg"))),
    ]);
    // Without knowing when people talk, an edit could cut a line in half.
    if (!heard && info.hasAudio && brief.clips.some((clip) => spokenWords(clip.prompt) > 0)) {
      throw new Error("The speech could not be read.");
    }
    const found = readFootage(measured, seconds);
    const footage: Footage = {
      ...found,
      seconds,
      lines: heard ?? [],
      clips: placeClips(plan, found.cuts, seconds),
    };

    const times = readStillTimes(stills);
    const files = (await readdir(folder)).filter((name) => name.startsWith("still-")).sort();
    const content: Anthropic.ContentBlockParam[] = [
      words(
        [
          `Episode: ${brief.title}`,
          brief.logline ? `Story: ${brief.logline}` : "",
          list("The director's notes, follow every one:", (plan.editNotes ?? []).map((note) => `- ${note}`)),
          "The footage:",
        ]
          .filter(Boolean)
          .join("\n\n"),
      ),
    ];
    let clip = -1;
    for (const [index, name] of files.entries()) {
      const at = times[index];
      if (at === undefined) break;
      const now = footage.clips.findLastIndex((item) => at >= item.start - 0.02);
      if (now !== clip) {
        clip = now;
        const item = footage.clips[clip];
        content.push(words(`<clip number="${clip + 1}" seconds="${range(item)}">\n${brief.clips[clip].prompt.slice(0, 1500)}\n</clip>`));
      }
      content.push(words(`${at.toFixed(1)}`), {
        type: "image",
        source: { type: "base64", media_type: "image/jpeg", data: (await readFile(path.join(folder, name))).toString("base64") },
      });
    }
    content.push(
      words(
        [
          list("What is said:", footage.lines.map((line) => `${range(line)} ${line.text}`)).slice(0, 8000) ||
            "Nothing is said, or it could not be read.",
          list("Cuts already in the footage:", footage.cuts.length ? [footage.cuts.map((cut) => cut.toFixed(1)).join(", ")] : []),
          list("Quiet gaps:", footage.quiet.length ? [footage.quiet.slice(0, 120).map(range).join(", ")] : []),
          list("Faults:", footage.faults.map((fault) => `${range(fault)} ${fault.kind} picture`)),
          `The footage is ${seconds.toFixed(1)} seconds long. Cut the episode.`,
        ]
          .filter(Boolean)
          .join("\n\n"),
      ),
    );

    const { answer, usd } = await askEditor(film, content, (WIZPER_USD_PER_MINUTE * seconds) / 60);
    await paid(usd);
    if (!answer) throw new Error("The editor stopped before it finished.");
    const { pieces, summary } = readEdit(answer, footage);
    const { buffer } = await renderEdit({ folder, film: source, pieces, fps: footage.fps });
    return {
      buffer,
      clips: footage.clips,
      cut: { takes: plan.shots!.map((shot) => shot.takeId), pieces, summary, sourceSeconds: seconds },
    };
  });
}
