import { mentionsName } from "@/lib/production/name-match";
import type { AdFinish } from "@/lib/ads/settings";
import type { CutPiece, FilmCut } from "@/lib/film/edit-rules";
import type { FilmShot } from "@/lib/review/rules";

/** Pure rules for an episode's score, room sound and colour. No network, no database. */
export const MUSIC_ENDPOINT = "sonilo/v1.1/video-to-music";
export const AMBIENCE_ENDPOINT = "sonilo/v1.1/text-to-sound-effects";
/** https://fal.ai/pricing (Dec 2026) */
export const MUSIC_USD_PER_SECOND = 0.009;
export const AMBIENCE_USD_PER_SECOND = 0.0018;
const MAX_AMBIENCE_SECONDS = 180;

export const GRADES = ["natural", "warm", "cool", "moody", "vivid"] as const;
export type Grade = (typeof GRADES)[number];
export const toGrade = (value: unknown): Grade =>
  GRADES.find((grade) => grade === value) ?? "natural";

export type SoundRole = "music" | "ambience";
export type SoundCue = { role: SoundRole; prompt: string; startSeconds: number; seconds: number };
export type FilmBrief = {
  title: string;
  logline: string | null;
  grade: Grade;
  music: string;
  sound: string;
  places: Array<{ name: string; description: string | null }>;
  clips: Array<{ title: string; prompt: string; seconds: number }>;
  /** Corrections and past lessons for the composer. They come first so they are never cut off. */
  musicNotes?: string[];
  /** Held drawings are not faults to cut around. */
  anime?: boolean;
  /** Only for a commercial. */
  ad?: AdFinish;
};
export type FilmFinishPlan = {
  grade: Grade;
  clipSeconds: number[];
  cues: SoundCue[];
  /** Which shot is where in this film, so a timecoded note finds its shot. */
  shots?: FilmShot[];
  /** What the film is about, so the edit and the score after it can be planned again. */
  brief?: FilmBrief;
  /** The director's notes and past lessons for the editor. */
  editNotes?: string[];
  /** Notes asked for another edit, so the last one is not used again. */
  newEdit?: boolean;
  /** The finished edit. Missing means the clips are simply joined. */
  cut?: FilmCut;
  editUsd?: number;
  /** The user asked for different music, so the old track is not used again. */
  newMusic?: boolean;
  /** Louder or quieter than usual, from the user's notes. */
  musicDb?: number;
  /** How much the music was turned down by itself to keep voices clear. Set after mixing. */
  musicCutDb?: number;
};

export type SoundJobParams = SoundCue & {
  episodeId: string;
  exportId: string;
  /** The joined film, so the score follows its cuts and mood. */
  film: { bucket: string; storagePath: string };
};

export function cueUsd(cue: Pick<SoundCue, "role" | "seconds">): number {
  // Billed per started second.
  return Math.ceil(cue.seconds) * (cue.role === "music" ? MUSIC_USD_PER_SECOND : AMBIENCE_USD_PER_SECOND);
}

/** Price shown before anything starts. */
export function soundUsd(seconds: number): number {
  return seconds > 0 ? Math.ceil(seconds) * (MUSIC_USD_PER_SECOND + AMBIENCE_USD_PER_SECOND) : 0;
}

/** One score for the whole film, plus room sound that runs unbroken across cuts in the same place. */
export function planFilmFinish(input: FilmBrief): FilmFinishPlan {
  const blocks: Array<{ place: string; start: number; seconds: number }> = [];
  const beats: string[] = [];
  let at = 0;
  let lastTitle: string | null = null;
  for (const clip of input.clips) {
    // After the edit one clip can be several pieces in a row. That is still one moment.
    if (clip.title !== lastTitle) beats.push(`${Math.round(at)}s ${clip.title}`);
    lastTitle = clip.title;
    // The longest matching name wins, so "Kitchen Door" is not mistaken for "Kitchen".
    const found = input.places
      .filter((place) => mentionsName(clip.prompt, place.name))
      .sort((a, b) => b.name.length - a.name.length)[0];
    const last = blocks.at(-1);
    const place = found?.name ?? last?.place ?? "";
    if (last && last.place === place && last.seconds + clip.seconds <= MAX_AMBIENCE_SECONDS) {
      last.seconds += clip.seconds;
    } else {
      blocks.push({ place, start: at, seconds: clip.seconds });
    }
    at += clip.seconds;
  }

  const music: SoundCue = {
    role: "music",
    startSeconds: 0,
    seconds: at,
    prompt: [
      "Instrumental film score only. No vocals. One continuous piece from the first second to the last.",
      ...(input.musicNotes?.length ? [`Must follow: ${input.musicNotes.join(" ").slice(0, 700)}`] : []),
      input.music ||
        (input.ad
          ? "Modern, warm and confident commercial score with a clear rhythm."
          : "Cinematic drama score, intimate and tense, strings, piano and low pulses."),
      `Story: ${input.logline || input.title}.`,
      `Moments: ${beats.join("; ")}.`,
      input.ad
        ? "This is a commercial. Start with an immediate hook, stay sparse under dialogue, lift when the product appears, and finish on one clean, satisfying final hit over the closing logo."
        : "Score it like a great film: restrained, sparse or silent under dialogue, following the feeling and never telling the audience what to feel. No stings or jolts. End unresolved, on a held note or silence.",
    ]
      .join(" ")
      .slice(0, 1800),
  };
  const ambience = blocks.map((block): SoundCue => {
    const place = input.places.find((item) => item.name === block.place);
    return {
      role: "ambience",
      startSeconds: block.start,
      seconds: block.seconds,
      prompt: [
        `Steady, quiet background room sound for a film scene in ${place?.name || "a quiet interior"}.`,
        (place?.description ?? "").slice(0, 400),
        input.sound,
        "Continuous and even. No music, no voices, no footsteps, no sudden sounds.",
      ]
        .filter(Boolean)
        .join(" ")
        .slice(0, 1000),
    };
  });
  return { grade: input.grade, clipSeconds: input.clips.map((clip) => clip.seconds), cues: [music, ...ambience], brief: input };
}

/** The plan after the edit: the score follows the new cuts, and every shot is where the edit put it. */
export function planAfterEdit(plan: FilmFinishPlan, cut: { pieces: CutPiece[]; card?: number }, clips: Array<{ start: number }>) {
  const { brief, shots } = plan;
  if (!brief || !shots) throw new Error("This film was planned before edits existed.");
  const pieces = cut.pieces.map((piece) => ({ ...piece, seconds: piece.to - piece.from }));
  const { clipSeconds, cues } = planFilmFinish({
    ...brief,
    clips: pieces.map((piece) => ({ ...brief.clips[piece.clip], seconds: piece.seconds })),
  });
  return {
    clipSeconds,
    // The score carries on under the end card.
    cues: cues.map((cue) => (cue.role === "music" ? { ...cue, seconds: cue.seconds + (cut.card ?? 0) } : cue)),
    shots: pieces.map((piece): FilmShot => ({
      ...shots[piece.clip],
      seconds: piece.seconds,
      from: piece.from - clips[piece.clip].start,
    })),
  };
}

/** The same cut lengths mean the old score still lines up, so nothing new is bought. */
export function sameTiming(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((value, index) => Math.abs(value - b[index]) < 0.15);
}
