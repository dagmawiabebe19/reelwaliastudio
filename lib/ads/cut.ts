import type { CutPiece, Footage } from "@/lib/film/edit-rules";

/** Keeps an ad at exactly its booked length: the pictures are trimmed to leave room, and the end card fills the rest. Pure code. */
export const MIN_CARD_SECONDS = 2.5;
export const MAX_CARD_SECONDS = 7;
const MIN_PIECE = 0.8;

/** What the editor aims for, in seconds. */
export const cutTarget = (seconds: number) => ({ min: seconds - 6, max: seconds - MIN_CARD_SECONDS });

export const wholeClips = (footage: Pick<Footage, "clips">): CutPiece[] =>
  footage.clips.map(({ start, end }, clip) => ({ clip, from: start, to: end, why: "" }));

/** Takes what is over from quiet ends and starts, the longest first. A spoken line is never cut. */
export function fitPieces(pieces: CutPiece[], footage: Pick<Footage, "fps" | "lines">, max: number): CutPiece[] {
  const fitted = pieces.map((piece) => ({ ...piece }));
  const frame = 1 / footage.fps;
  let over = Math.ceil((fitted.reduce((sum, piece) => sum + piece.to - piece.from, 0) - max) / frame - 0.01);
  while (over > 0) {
    const room = fitted.flatMap((piece) => {
      const lines = footage.lines.filter((line) => line.start < piece.to && line.end > piece.from);
      const spare = piece.to - piece.from - MIN_PIECE;
      const tail = Math.min(spare, lines.length ? piece.to - Math.max(...lines.map((line) => line.end)) - 0.18 : spare);
      const head = lines.length ? Math.min(spare, Math.min(...lines.map((line) => line.start)) - piece.from - 0.12) : 0;
      return [
        { piece, side: "to" as const, spare: tail },
        { piece, side: "from" as const, spare: head },
      ];
    });
    const best = room.sort((a, b) => b.spare - a.spare)[0];
    if (!best || best.spare < frame) break;
    best.piece[best.side] += best.side === "to" ? -frame : frame;
    over -= 1;
  }
  return fitted;
}

export function cardSeconds(pieces: CutPiece[], seconds: number, fps: number): number {
  const used = pieces.reduce((sum, piece) => sum + piece.to - piece.from, 0);
  return Math.round(Math.min(MAX_CARD_SECONDS, Math.max(MIN_CARD_SECONDS, seconds - used)) * fps) / fps;
}
