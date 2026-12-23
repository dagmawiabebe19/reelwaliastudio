import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";
import { ffmpeg } from "@/lib/film/ffmpeg";
import { finalArgs, loudnessArgs, mixArgs, readLoudness, type MixTrack } from "@/lib/film/ffmpeg-args";
import type { FilmFinishPlan } from "@/lib/film/sound-plan";
import { findExportProblem, probeMp4 } from "@/lib/media/mp4-probe";

/** Mixes local files into the final episode. No network, so it can be tested for free. */
export async function mixFilm(input: {
  folder: string;
  film: string;
  tracks: MixTrack[];
  plan: Pick<FilmFinishPlan, "grade">;
}): Promise<{ file: string; buffer: Buffer }> {
  const raw = probeMp4(await readFile(input.film));
  if (!raw.durationSeconds || !raw.width || !raw.height) throw new Error("The joined film can't be read.");
  const mix = path.join(input.folder, "mix.wav");
  const file = path.join(input.folder, "final.mp4");
  await ffmpeg(
    mixArgs({
      film: input.film,
      filmHasSound: raw.hasAudio,
      tracks: input.tracks,
      seconds: raw.durationSeconds,
      output: mix,
    }),
  );
  const loudness = readLoudness(await ffmpeg(loudnessArgs(mix)));
  await ffmpeg(
    finalArgs({
      film: input.film,
      mix,
      loudness,
      grade: input.plan.grade,
      seconds: raw.durationSeconds,
      output: file,
    }),
    200_000,
  );
  const buffer = await readFile(file);
  const problem = findExportProblem(probeMp4(buffer), {
    width: raw.width,
    height: raw.height,
    clips: [{ durationSeconds: raw.durationSeconds, hasAudio: loudness !== null }],
  });
  if (problem) throw new Error(problem);
  if (loudness !== null) {
    const after = readLoudness(await ffmpeg(loudnessArgs(file)));
    if (after === null || after < -26) throw new Error("The final mix came out too quiet.");
  }
  return { file, buffer };
}
