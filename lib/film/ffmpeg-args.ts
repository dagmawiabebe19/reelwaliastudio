import type { Grade } from "@/lib/film/sound-plan";

/** Builds and reads ffmpeg commands. Pure, so tests can run them on any machine. */
export type MixTrack = {
  file: string;
  role: "music" | "ambience";
  startSeconds: number;
  seconds: number;
};

const GRADE_FILTERS: Record<Grade, string | null> = {
  natural: null,
  warm: "colorbalance=rs=0.02:bs=-0.03:rm=0.03:bm=-0.03,eq=contrast=1.04:saturation=1.05",
  cool: "colorbalance=rs=-0.03:bs=0.03:rm=-0.02:bm=0.03,eq=contrast=1.04:saturation=0.96",
  moody: "colorbalance=rs=-0.02:bs=0.03:rh=0.02:bh=-0.02,eq=contrast=1.09:saturation=0.88",
  vivid: "eq=contrast=1.06:saturation=1.15",
};

/** Speech-first loudness for phones. */
export const TARGET_LUFS = -16;
const FORMAT = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo";
const n = (value: number) => value.toFixed(3);

/** Speech stays in front: the score dips whenever someone talks. */
export function mixArgs(input: {
  film: string;
  filmHasSound: boolean;
  tracks: MixTrack[];
  seconds: number;
  output: string;
  /** Louder or quieter score, in dB. */
  musicDb?: number;
  /** Also save the clips' own sound and the dipped score alone, to compare them. */
  stems?: { voice: string; music: string };
}): string[] {
  const { tracks, seconds } = input;
  const music = tracks.filter((track) => track.role === "music");
  const inputs = ["-i", input.film, ...tracks.flatMap((track) => ["-i", track.file])];
  const filters: string[] = [];
  const mix = ["[voice]"];
  const base = input.filmHasSound
    ? `[0:a:0]${FORMAT},apad,atrim=0:${n(seconds)}`
    : `anullsrc=r=48000:cl=stereo,atrim=0:${n(seconds)}`;
  filters.push(
    music.length
      ? `${base},asplit=${music.length + 1}[voice]${music.map((_, i) => `[key${i}]`).join("")}`
      : `${base}[voice]`,
  );
  let key = 0;
  tracks.forEach((track, index) => {
    const length = Math.max(0.5, Math.min(track.seconds, seconds - track.startSeconds));
    const fade = Math.min(track.role === "music" ? 1.2 : 0.6, length / 4);
    const loudness = track.role === "music" ? "loudnorm=I=-23:TP=-3:LRA=9" : "loudnorm=I=-36:TP=-9:LRA=5";
    const chain =
      `[${index + 1}:a:0]${FORMAT},${loudness},${FORMAT},atrim=0:${n(length)},` +
      `afade=t=in:d=${n(track.role === "music" ? 0.15 : fade)},` +
      `afade=t=out:st=${n(length - fade)}:d=${n(fade)},` +
      `adelay=${Math.round(track.startSeconds * 1000)}:all=1,apad,atrim=0:${n(seconds)}`;
    if (track.role === "music") {
      filters.push(`${chain}[raw${index}]`);
      filters.push(
        `[raw${index}][key${key}]sidechaincompress=threshold=0.02:ratio=5:attack=60:release=700,volume=${n(input.musicDb ?? 0)}dB[t${index}]`,
      );
      key += 1;
    } else {
      filters.push(`${chain}[t${index}]`);
    }
    mix.push(`[t${index}]`);
  });
  const stems = music.length ? input.stems : undefined;
  if (stems) {
    const scores = tracks.flatMap((track, index) => (track.role === "music" ? [index] : []));
    filters.push("[voice]asplit=2[voicemix][voicestem]");
    mix[0] = "[voicemix]";
    for (const index of scores) {
      filters.push(`[t${index}]asplit=2[m${index}][s${index}]`);
      mix[mix.indexOf(`[t${index}]`)] = `[m${index}]`;
    }
    filters.push(
      `${scores.map((index) => `[s${index}]`).join("")}amix=inputs=${scores.length}:duration=first:normalize=0[musicstem]`,
    );
  }
  filters.push(`${mix.join("")}amix=inputs=${mix.length}:duration=first:normalize=0[out]`);
  return [
    "-y",
    ...inputs,
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[out]",
    "-c:a",
    "pcm_s16le",
    "-ar",
    "48000",
    input.output,
    ...(stems ? ["-map", "[voicestem]", "-c:a", "pcm_s16le", stems.voice] : []),
    ...(stems ? ["-map", "[musicstem]", "-c:a", "pcm_s16le", stems.music] : []),
  ];
}

/** How far the score should sit under speech. */
const MUSIC_GAP_DB = 12;

/** Loudness every tenth of a second. */
function loudnessCurve(log: string): Map<string, number> {
  return new Map([...log.matchAll(/\bt:\s*([\d.]+)\s.*?\bM:\s*(-?[\d.]+)/g)].map((m) => [m[1], Number(m[2])]));
}

/** How many dB to turn the score down so it stays under the voices. 0 when it already does. */
export function musicCut(voiceLog: string, musicLog: string, wantedDb = 0): number {
  const average = readLoudness(voiceLog);
  if (average === null) return 0;
  const music = loudnessCurve(musicLog);
  const gaps = [...loudnessCurve(voiceLog)]
    // Only while someone is talking: near the average level or above it.
    .filter(([at, level]) => level > Math.max(-45, average - 8) && music.has(at))
    .map(([at, level]) => level - music.get(at)!)
    .sort((a, b) => a - b);
  if (gaps.length < 10) return 0;
  // Judged by the loudest quarter of the score, not the average moment.
  const gap = gaps[Math.floor(gaps.length / 4)];
  const cut = MUSIC_GAP_DB - Math.max(0, wantedDb) - gap;
  return cut > 1 ? Math.min(12, cut) : 0;
}

export function loudnessArgs(file: string): string[] {
  return ["-i", file, "-map", "0:a:0", "-af", "ebur128=peak=true", "-f", "null", "-"];
}

/** Average loudness from ffmpeg's report, or null for silence. */
export function readLoudness(log: string): number | null {
  const value = Number([...log.matchAll(/\bI:\s+(-?[\d.]+) LUFS/g)].at(-1)?.[1]);
  return Number.isFinite(value) && value > -60 ? value : null;
}

export function finalArgs(input: {
  film: string;
  mix: string;
  loudness: number | null;
  grade: Grade;
  /** An ad's end card keeps its exact brand colours: the grade stops here. */
  gradeUntil?: number;
  seconds: number;
  output: string;
}): string[] {
  // Storage takes files up to 50 MB, so long episodes get a slightly lower ceiling.
  const maxKbps = Math.round(Math.min(9000, (46 * 8000) / Math.max(1, input.seconds) - 192));
  const gain =
    input.loudness === null ? 0 : Math.max(-14, Math.min(14, TARGET_LUFS - input.loudness));
  const until = input.gradeUntil;
  const grade = GRADE_FILTERS[input.grade]
    ?.split(",")
    .map((filter) => (until ? `${filter}:enable='lt(t,${n(until)})'` : filter))
    .join(",");
  return [
    "-y",
    "-i",
    input.film,
    "-i",
    input.mix,
    "-map",
    "0:v:0",
    "-map",
    "1:a:0",
    ...(grade
      ? ["-vf", `${grade},format=yuv420p`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-maxrate", `${maxKbps}k`, "-bufsize", `${maxKbps}k`]
      : ["-c:v", "copy"]),
    "-af",
    `volume=${gain.toFixed(2)}dB,alimiter=limit=0.84:level=false`,
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-ar",
    "48000",
    "-movflags",
    "+faststart",
    input.output,
  ];
}

export function inspectArgs(file: string, hasAudio: boolean): string[] {
  return [
    "-i",
    file,
    "-map",
    "0:v:0",
    "-vf",
    "scale=240:-2,blackdetect=d=0.5:pix_th=0.08,freezedetect=n=-60dB:d=3",
    ...(hasAudio ? ["-map", "0:a:0", "-af", "volumedetect"] : []),
    "-f",
    "null",
    "-",
  ];
}

const sum = (log: string, pattern: RegExp) =>
  [...log.matchAll(pattern)].reduce((total, match) => total + Number(match[1]), 0);

/** What a machine can measure. `serious` means the clip is broken, not just imperfect. */
export function readInspection(
  log: string,
  expected: {
    seconds: number;
    actualSeconds: number | null;
    portrait: boolean;
    width: number | null;
    height: number | null;
    wantsSound: boolean;
    hasSound: boolean;
    /** Seconds the picture may hold still, as anime does on purpose. */
    holdSeconds?: number;
  },
): { serious: boolean; problems: string[] } {
  const serious: string[] = [];
  const minor: string[] = [];
  const black = sum(log, /black_duration:([\d.]+)/g);
  const frozen = [...log.matchAll(/freeze_duration: ([\d.]+)/g)]
    .map((match) => Number(match[1]))
    .filter((length) => length >= (expected.holdSeconds ?? 0))
    .reduce((total, length) => total + length, 0);
  const loudest = Number(log.match(/max_volume: (-?[\d.]+) dB/)?.[1]);
  const { actualSeconds, width, height } = expected;

  if (black > 1) serious.push(`${black.toFixed(1)} seconds of black picture.`);
  else if (black > 0) minor.push("A short black flash.");
  if (frozen > expected.seconds / 2) serious.push("The picture freezes for most of the clip.");
  else if (frozen > 0) minor.push(`The picture holds still for ${frozen.toFixed(1)} seconds.`);
  if (expected.wantsSound && (!expected.hasSound || loudest < -50)) serious.push("There is no sound.");
  if (actualSeconds !== null && Math.abs(actualSeconds - expected.seconds) > 1) {
    serious.push(`It is ${actualSeconds.toFixed(1)} seconds long instead of ${expected.seconds}.`);
  }
  if (width && height) {
    if (width < height !== expected.portrait) serious.push("The picture has the wrong shape.");
    else if (Math.min(width, height) < 700) serious.push(`It is only ${Math.min(width, height)}p, not 720p.`);
  }
  return { serious: serious.length > 0, problems: [...serious, ...minor] };
}

/** Finds black, frozen and silent stretches in a finished episode. */
export function faultArgs(file: string, hasAudio: boolean): string[] {
  return [
    "-i",
    file,
    "-vf",
    "scale=240:-2,blackdetect=d=0.5:pix_th=0.08,freezedetect=n=-60dB:d=3",
    ...(hasAudio ? ["-af", "silencedetect=n=-50dB:d=4"] : ["-an"]),
    "-f",
    "null",
    "-",
  ];
}

/** Everything the editor needs measured in the joined clips: cuts, quiet gaps, black and frozen moments. */
export function footageArgs(file: string, hasAudio: boolean): string[] {
  return [
    "-i",
    file,
    "-vf",
    "scale=240:-2,scdet=t=12,blackdetect=d=0.2:pix_th=0.08,freezedetect=n=-60dB:d=1.5",
    ...(hasAudio ? ["-af", "silencedetect=n=-35dB:d=0.2"] : ["-an"]),
    "-f",
    "null",
    "-",
  ];
}

/** One picture every `step` seconds. The report says which second each one shows. */
export function stillsArgs(file: string, step: number, output: string): string[] {
  return [
    "-y",
    "-i",
    file,
    "-an",
    "-vf",
    `select='isnan(prev_selected_t)+gte(t-prev_selected_t,${n(step)})',showinfo,scale=320:-2`,
    "-vsync",
    "vfr",
    "-q:v",
    "5",
    output,
  ];
}

export function readStillTimes(log: string): number[] {
  return [...log.matchAll(/showinfo.*?pts_time:([\d.]+)/g)].map((match) => Number(match[1]));
}

/** One piece of the edit in its own file. Short sound fades stop clicks at the cuts. */
export function pieceArgs(input: {
  film: string;
  from: number;
  to: number;
  fps: number;
  hasAudio: boolean;
  output: string;
}): string[] {
  const seconds = input.to - input.from;
  return [
    "-y",
    "-ss",
    input.from.toFixed(4),
    "-i",
    input.film,
    "-map",
    "0:v:0",
    ...(input.hasAudio
      ? [
          "-map",
          "0:a:0",
          "-af",
          `${FORMAT},apad,atrim=0:${n(seconds)},afade=t=in:d=0.03,afade=t=out:st=${n(seconds - 0.04)}:d=0.04`,
          "-c:a",
          "pcm_s16le",
        ]
      : []),
    "-r",
    String(input.fps),
    "-frames:v",
    String(Math.round(seconds * input.fps)),
    "-t",
    seconds.toFixed(4),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "16",
    "-bf",
    "0",
    "-pix_fmt",
    "yuv420p",
    "-video_track_timescale",
    "90000",
    input.output,
  ];
}

/** A still picture as a piece of the edit, with silence, so the score can carry it. */
export function cardArgs(input: {
  picture: string;
  seconds: number;
  fps: number;
  width: number;
  height: number;
  hasAudio: boolean;
  output: string;
}): string[] {
  return [
    "-y",
    "-loop",
    "1",
    "-framerate",
    String(input.fps),
    "-i",
    input.picture,
    ...(input.hasAudio ? ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-map", "0:v:0", "-map", "1:a:0", "-c:a", "pcm_s16le"] : []),
    "-vf",
    `scale=${input.width}:${input.height},setsar=1,fade=t=in:d=0.25,format=yuv420p`,
    "-r",
    String(input.fps),
    "-frames:v",
    String(Math.round(input.seconds * input.fps)),
    "-t",
    input.seconds.toFixed(4),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "16",
    "-bf",
    "0",
    "-video_track_timescale",
    "90000",
    input.output,
  ];
}

/** Join the pieces. The picture is only made again if the file would be too big to store. */
export function joinArgs(input: { list: string; hasAudio: boolean; maxKbps: number | null; output: string }): string[] {
  return [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    input.list,
    ...(input.maxKbps
      ? ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-maxrate", `${input.maxKbps}k`, "-bufsize", `${input.maxKbps}k`]
      : ["-c:v", "copy"]),
    ...(input.hasAudio ? ["-c:a", "aac", "-b:a", "192k", "-ar", "48000"] : []),
    "-movflags",
    "+faststart",
    input.output,
  ];
}
