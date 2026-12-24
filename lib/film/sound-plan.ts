import { mentionsName } from "@/lib/production/name-match";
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
export type FilmFinishPlan = {
  grade: Grade;
  clipSeconds: number[];
  cues: SoundCue[];
  /** Which shot is where in this film, so a timecoded note finds its shot. */
  shots?: FilmShot[];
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
export function planFilmFinish(input: {
  title: string;
  logline: string | null;
  grade: Grade;
  music: string;
  sound: string;
  places: Array<{ name: string; description: string | null }>;
  clips: Array<{ title: string; prompt: string; seconds: number }>;
  /** Corrections and past lessons for the composer. They come first so they are never cut off. */
  musicNotes?: string[];
}): FilmFinishPlan {
  const blocks: Array<{ place: string; start: number; seconds: number }> = [];
  const beats: string[] = [];
  let at = 0;
  for (const clip of input.clips) {
    beats.push(`${Math.round(at)}s ${clip.title}`);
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
      input.music || "Cinematic drama score, intimate and tense, strings, piano and low pulses.",
      `Story: ${input.logline || input.title}.`,
      `Moments: ${beats.join("; ")}.`,
      "Start with an immediate hook, stay sparse under dialogue, build tension steadily, and end on an unresolved cliffhanger.",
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
  return { grade: input.grade, clipSeconds: input.clips.map((clip) => clip.seconds), cues: [music, ...ambience] };
}

/** The same cut lengths mean the old score still lines up, so nothing new is bought. */
export function sameTiming(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((value, index) => Math.abs(value - b[index]) < 0.15);
}
