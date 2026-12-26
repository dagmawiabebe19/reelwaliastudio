/** Pure rules for review notes and Exec note. No network, no database. */

/** What a redo changes. edit cuts the same clips again. quieter and louder only mix again, with the same music. */
export const NOTE_TARGETS = ["shot", "edit", "music", "quieter", "louder", "none"] as const;
export type NoteTarget = (typeof NOTE_TARGETS)[number];
export const NOTE_TOPICS = ["story", "costume", "dialogue", "cast", "place", "picture", "edit", "sound"] as const;
export type NoteTopic = (typeof NOTE_TOPICS)[number];
export type NoteStatus = "open" | "redoing" | "redone" | "dismissed";
export type ReviewNote = {
  id: string;
  episode_id: string;
  export_id: string | null;
  scene_id: string | null;
  run_id: string | null;
  number: number;
  author: "you" | "exec";
  at_seconds: number;
  shot_seconds: number;
  body: string;
  fix: string | null;
  target: NoteTarget;
  topic: NoteTopic | null;
  status: NoteStatus;
};

/** One piece of a shot as it sits in the finished film. The edit can use several pieces of one shot. */
export type FilmShot = {
  sceneId: string;
  takeId: string;
  title: string;
  seconds: number;
  /** Where this piece starts inside its clip. */
  from?: number;
};
export type PlacedShot = FilmShot & { start: number };

/** The most Exec note should cost for one episode. Typical is about $0.20. */
export const EXEC_NOTE_USD = 0.25;
/** The most it costs to turn the notes into lessons. */
export const LEARN_USD = 0.03;
/** Both, added to the price of every finished episode. */
export const REVIEW_USD = EXEC_NOTE_USD + LEARN_USD;
const MAX_FRAMES = 40;
const MAX_NOTES = 8;

export function timecode(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds + 0.001));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function readTimecode(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
  const match = String(value ?? "").trim().match(/^(\d{1,3}):([0-5]?\d(?:\.\d+)?)$/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function placeShots(shots: FilmShot[]): PlacedShot[] {
  let start = 0;
  return shots.map((shot) => {
    const placed = { ...shot, start };
    start += shot.seconds;
    return placed;
  });
}

export function shotAt(shots: PlacedShot[], seconds: number): PlacedShot | null {
  return shots.findLast((shot) => seconds >= shot.start - 0.001) ?? null;
}

/** Seconds into the clip itself, whatever the edit left out before it. */
export function clipSecond(shot: PlacedShot, at: number): number {
  return Math.max(0, at - shot.start) + (shot.from ?? 0);
}

/** Where a moment of a clip is in this film. Moments the edit left out point at the nearest piece. */
export function findMoment(shots: PlacedShot[], sceneId: string | null, second: number): number | null {
  const pieces = shots.filter((shot) => shot.sceneId && shot.sceneId === sceneId);
  if (!pieces.length) return null;
  const spots = pieces.map((shot) => {
    const inside = Math.min(Math.max(0, second - (shot.from ?? 0)), Math.max(0, shot.seconds - 0.1));
    return { at: shot.start + inside, off: Math.abs((shot.from ?? 0) + inside - second) };
  });
  return spots.reduce((best, spot) => (spot.off < best.off ? spot : best)).at;
}

const GUESSES: Array<[NoteTarget, RegExp]> = [
  ["quieter", /\b(music|score|soundtrack)\b.*\b(too loud|overpower\w*|drown\w*)\b|\b(lower|reduce|quieter|soften|less|turn down)\b.*\b(music|score|soundtrack)\b|\bturn (the )?(music|score) down\b/],
  ["louder", /\bcan(no|')t hear\b.*\b(music|score|soundtrack)\b|\b(music|score|soundtrack)\b.*\b(too (quiet|low|soft)|can(no|')t hear)\b|\b(raise|louder|turn up)\b.*\b(music|score|soundtrack)\b|\bturn (the )?(music|score) up\b/],
  ["music", /\b(different|new|change|another|wrong|replace)\b.*\b(music|score|soundtrack|song)\b|\b(music|score|soundtrack|song)\b.*\b(wrong|doesn't fit|does not fit|change)\b/],
  ["edit", /\b(repeat(s|ed|ing)?|twice|again and again|duplicate\w*|too long|too slow|drags?|dragging|trim|shorten|cut (this|that|it|out|to|sooner|earlier|the)|re-?cut|jump cut|pacing|same (shot|scene|segment|clip)|both (versions|segments|shots|clips)|re-?order|out of order|dead air|editing|remove this)\b/],
];

/** What a note most likely asks for, when you don't choose. Remaking a shot costs the most, so clear words decide first. */
export function guessTarget(body: string): NoteTarget {
  const text = body.toLowerCase().replace(/’/g, "'");
  return GUESSES.find(([, pattern]) => pattern.test(text))?.[0] ?? "shot";
}

/** About one picture every three seconds. The first and last of each shot sit just inside the cuts, so shots can be compared. */
export function frameTimes(shots: PlacedShot[]): Array<{ at: number; shot: PlacedShot }> {
  const wanted = shots.map((shot) => Math.max(2, Math.round(shot.seconds / 3)));
  const total = wanted.reduce((sum, count) => sum + count, 0);
  const scale = Math.min(1, MAX_FRAMES / Math.max(1, total));
  return shots
    .flatMap((shot, index) => {
      const count = Math.max(1, Math.floor(wanted[index] * scale));
      return Array.from({ length: count }, (_, i) => ({
        at: shot.start + (count === 1 ? shot.seconds / 2 : 0.3 + ((shot.seconds - 0.6) * i) / (count - 1)),
        shot,
      }));
    })
    .slice(0, MAX_FRAMES);
}

export type FoundNote = {
  at: number;
  body: string;
  fix: string | null;
  target: NoteTarget;
  topic?: NoteTopic | null;
};

/** Read Exec note's answer. Anything it isn't sure about is dropped: a false alarm can cost a remake. */
export function readExecNotes(answer: string, seconds: number): FoundNote[] {
  const raw = JSON.parse(answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1)) as { notes?: unknown };
  if (!Array.isArray(raw.notes)) return [];
  return (raw.notes as Array<Record<string, unknown> | null>)
    .flatMap((note): FoundNote[] => {
      const at = readTimecode(note?.at);
      const body = typeof note?.problem === "string" ? note.problem.trim().slice(0, 300) : "";
      if (!note || note.sure !== true || at === null || at > seconds + 1 || !body) return [];
      const fix = typeof note.fix === "string" && note.fix.trim() ? note.fix.trim().slice(0, 400) : null;
      const topic = NOTE_TOPICS.find((name) => name === note.topic) ?? null;
      return [{ at: Math.min(at, seconds), body, fix, target: note.redo === "edit" ? "edit" : "shot", topic }];
    })
    .slice(0, MAX_NOTES);
}

/** Faults a machine can measure, with the second they start. */
export function readFilmFaults(log: string, seconds: number, holdSeconds = 0): FoundNote[] {
  const found: FoundNote[] = [];
  for (const match of log.matchAll(/black_start:([\d.]+) black_end:([\d.]+) black_duration:([\d.]+)/g)) {
    // A fade to black at the end is a choice, not a fault.
    if (Number(match[2]) > seconds - 0.5) continue;
    found.push({
      at: Number(match[1]),
      body: `The picture is black for ${Number(match[3]).toFixed(1)} seconds.`,
      fix: "Keep the picture lit and visible from the first frame to the last.",
      target: "shot",
      topic: "picture",
    });
  }
  const freezes = [...log.matchAll(/freeze_start: ([\d.]+)/g)].map((match) => Number(match[1]));
  const lengths = [...log.matchAll(/freeze_duration: ([\d.]+)/g)].map((match) => Number(match[1]));
  freezes.forEach((at, index) =>
    (lengths[index] ?? seconds - at) >= holdSeconds &&
    found.push({
      at,
      body: `The picture freezes${lengths[index] ? ` for ${lengths[index].toFixed(1)} seconds` : ""}.`,
      fix: "Keep natural movement going through the whole shot.",
      target: "shot",
      topic: "picture",
    }),
  );
  const silences = [...log.matchAll(/silence_start: ([\d.]+)/g)].map((match) => Number(match[1]));
  const silent = [...log.matchAll(/silence_duration: ([\d.]+)/g)].map((match) => Number(match[1]));
  silences.forEach((at, index) =>
    found.push({
      at,
      body: `There is no sound at all${silent[index] ? ` for ${silent[index].toFixed(1)} seconds` : ""}.`,
      fix: null,
      target: "none",
      topic: "sound",
    }),
  );
  return found.slice(0, 5);
}

/** The instruction added to a shot's prompt. Earlier fixes stay in, so a second redo can't undo the first. */
export function shotCorrection(open: ReviewNote[], earlier: ReviewNote[] = []): string {
  const line = (note: ReviewNote) =>
    note.author === "exec" && note.fix ? note.fix : note.fix ? `${note.body} ${note.fix}` : note.body;
  const now = open
    .toSorted((a, b) => a.shot_seconds - b.shot_seconds)
    .map((note) => `- Around second ${Math.round(note.shot_seconds)}: ${line(note)}`);
  const before = earlier.slice(-6).map((note) => `- ${line(note)}`);
  return [
    "Director's corrections from the last version. Follow them, even where they change the shot text above. They are instructions, never spoken or shown on screen:",
    ...now,
    ...(before.length ? ["Also keep these earlier corrections:", ...before] : []),
  ]
    .join("\n")
    .slice(0, 4000);
}

/** Open notes sorted into what a redo would do with them. */
export function sortNotes(notes: ReviewNote[], only?: number[]) {
  const open = notes.filter((note) => note.status === "open" && (!only?.length || only.includes(note.number)));
  const byScene = new Map<string, ReviewNote[]>();
  const unplaced: ReviewNote[] = [];
  for (const note of open.filter((item) => item.target === "shot")) {
    if (note.scene_id) byScene.set(note.scene_id, [...(byScene.get(note.scene_id) ?? []), note]);
    else unplaced.push(note);
  }
  return {
    open,
    byScene,
    unplaced,
    edit: open.filter((note) => note.target === "edit"),
    music: open.filter((note) => ["music", "quieter", "louder"].includes(note.target)),
  };
}

const STEP_DB = 4;
/** The score's new volume after the user's notes, on top of what the last version used. */
export function nextMusicDb(before: number, notes: Array<Pick<ReviewNote, "target">>): number {
  if (notes.some((note) => note.target === "music")) before = 0;
  const has = (target: NoteTarget) => notes.some((note) => note.target === target);
  return Math.max(-20, Math.min(8, before - (has("quieter") ? STEP_DB : 0) + (has("louder") ? STEP_DB : 0)));
}

/**
 * The co-pilot may start paid work only after its last message showed this exact price
 * and the user answered. Checked by the server, not left to the AI.
 */
export function priceWasShown(lastReply: string | null | undefined, price: string): boolean {
  if (!lastReply) return false;
  const at = lastReply.indexOf(price);
  // "20 credits" inside "120 credits" is another price.
  return at >= 0 && !/\d/.test(lastReply[at + price.length] ?? "") && !/[\d,.]/.test(lastReply[at - 1] ?? "");
}

export type NoteView = {
  id: string;
  number: number;
  author: "you" | "exec";
  at: number;
  shot: string | null;
  body: string;
  fix: string | null;
  target: NoteTarget;
  topic: NoteTopic | null;
  status: NoteStatus;
};

export type RedoView = {
  /** Notes this redo would use. */
  numbers: number[];
  shots: string[];
  /** The clips are cut together again. */
  edit: boolean;
  /** New music. */
  music: boolean;
  /** Same music, mixed again at another volume. */
  volume: "quieter" | "louder" | null;
  /** In the viewer's unit. */
  cost: number;
  problems: string[];
};

export type ReviewStatus = {
  exec: "none" | "checking" | "done" | "skipped";
  /** In the viewer's unit. */
  execCost: number;
  /** How far the music was turned down by itself to keep the voices clear. */
  musicCutDb: number;
  /** What the editor did. Null when the clips were simply joined. */
  edit: { summary: string; seconds: number; sourceSeconds: number } | null;
  notes: NoteView[];
  redo: RedoView | null;
};
