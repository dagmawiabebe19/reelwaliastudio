import "server-only";

import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CutPiece } from "@/lib/film/edit-rules";
import { ffmpeg } from "@/lib/film/ffmpeg";
import { cardArgs, joinArgs, pieceArgs } from "@/lib/film/ffmpeg-args";
import { findExportProblem, probeMp4 } from "@/lib/media/mp4-probe";

/** Storage takes files up to 50 MB. */
const MAX_BYTES = 46_000_000;

/** Plenty for 720p. */
const CARD_KBPS = 9000;

/** Cuts local files into the edited film. No network, so it can be tested for free. */
export async function renderEdit(input: {
  folder: string;
  film: string;
  pieces: Array<Pick<CutPiece, "from" | "to">>;
  fps: number;
  /** A still picture after the last piece, for an ad. */
  card?: { png: Buffer; seconds: number };
}): Promise<{ file: string; buffer: Buffer }> {
  const raw = probeMp4(await readFile(input.film));
  if (!raw.width || !raw.height) throw new Error("The joined film can't be read.");
  const files = input.pieces.map((_, index) => path.join(input.folder, `piece-${index}.mov`));
  // One at a time keeps memory low.
  for (const [index, piece] of input.pieces.entries()) {
    await ffmpeg(pieceArgs({ ...piece, film: input.film, fps: input.fps, hasAudio: raw.hasAudio, output: files[index] }));
  }
  if (input.card) {
    const picture = path.join(input.folder, "card.png");
    const output = path.join(input.folder, "card.mov");
    await writeFile(picture, input.card.png);
    await ffmpeg(
      cardArgs({ picture, seconds: input.card.seconds, fps: input.fps, width: raw.width, height: raw.height, hasAudio: raw.hasAudio, output }),
    );
    files.push(output);
  }
  const list = path.join(input.folder, "pieces.txt");
  await writeFile(list, files.map((file) => `file '${path.basename(file)}'`).join("\n"));
  const file = path.join(input.folder, "edit.mp4");
  // A drawn picture and a filmed one are coded differently, so with a card everything is coded once more.
  const seconds = input.pieces.reduce((sum, piece) => sum + piece.to - piece.from, input.card?.seconds ?? 0);
  await ffmpeg(joinArgs({ list, hasAudio: raw.hasAudio, maxKbps: input.card ? CARD_KBPS : null, output: file }));
  if ((await stat(file)).size > MAX_BYTES) {
    const maxKbps = Math.round((MAX_BYTES * 8) / 1000 / seconds - 192);
    await ffmpeg(joinArgs({ list, hasAudio: raw.hasAudio, maxKbps, output: file }));
  }
  const buffer = await readFile(file);
  const problem = findExportProblem(probeMp4(buffer), {
    width: raw.width,
    height: raw.height,
    clips: [{ durationSeconds: seconds, hasAudio: raw.hasAudio }],
  });
  if (problem) throw new Error(problem);
  return { file, buffer };
}
