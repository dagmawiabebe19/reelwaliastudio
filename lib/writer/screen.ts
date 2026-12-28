import { spokenWords, type EpisodePlan } from "@/lib/episode-plan/plan";
import { withoutBlocking } from "@/lib/production/blocking";

/** What the testers of a script see and say. Pure code: used by the server, the page and tests. */

/** One way an episode, or a season, could be told. */
export type Approach = { name: string; opening: string; want: string; loss: string; secret: string; turn: string; ending: string; why: string };
export type LineNote = { shot: number; line: string; fault: string };
export type ScriptNote = { shot: number; problem: string; serious: boolean };
/** What someone who saw only the screen could say afterwards. */
export type Viewer = {
  who: string;
  wants: string;
  matters: string;
  fears: string;
  moments: { shot: number; thinks: string; lost: string; bored: boolean }[];
  next: "yes" | "maybe" | "no";
  /** The moment they would tell a friend about. A rewrite must not lose it. */
  best: string;
};
export type ScriptTest = {
  viewer: Viewer;
  /** Whether the viewer's answers match what the script meant. */
  understood: { wants: boolean; matters: boolean; fears: boolean };
  notes: ScriptNote[];
  lines: LineNote[];
};

/** Two rewrites at most: after that the problem is the story, not the script. */
export const MAX_REWRITES = 2;

const SPEECH = /(["\u201c][^"\u201c\u201d]*["\u201d])/;
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Swap names for letters everywhere except in speech, because viewers only learn a name when someone says it. */
function hideNames(text: string, labels: [string, string][]): string {
  return text
    .split(SPEECH)
    .map((part) => {
      if (SPEECH.test(part)) return part;
      return labels.reduce(
        (out, [name, label]) => out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, "giu"), label),
        part,
      );
    })
    .join("");
}

/** The episode as a stranger gets it: no names, titles, notes, season story or plan. `looks` is how people who already exist look. */
export function onScreen(plan: EpisodePlan, looks: Record<string, string> = {}): string {
  const letter = (index: number) => String.fromCharCode(65 + (index % 26));
  // Longest first, so "Ann Lee" is replaced before "Ann".
  const labels = [
    ...plan.cast.map((person, i): [string, string] => [person.name, `Person ${letter(i)}`]),
    ...plan.places.map((place, i): [string, string] => [place.name, `Place ${i + 1}`]),
  ].toSorted((a, b) => b[0].length - a[0].length);
  const cover = (text: string) => hideNames(text, labels);
  const people = plan.cast.map((person, i) => `Person ${letter(i)}: ${cover(person.description || looks[person.name] || "")}`);
  const places = plan.places.map((place, i) => `Place ${i + 1}: ${cover(place.description || looks[place.name] || "")}`);
  let at = 0;
  const shots = plan.shots.map((shot, i) => {
    const from = at;
    at += shot.seconds;
    const seen = withoutBlocking(shot.prompt).replace(/^(?:Look: .*|.{1,60} wears [^\n]*)$/gm, "").trim();
    return `Shot ${i + 1}, ${from} to ${at} seconds:\n${cover(seen)}`;
  });
  return [...people, ...places, "", ...shots].join("\n");
}

const PRONOUN = /(?<![\p{L}\p{N}])(?:she|he|they)(?![\p{L}\p{N}])/iu;

/** Who says a line: the first person named in its own sentence, never the one spoken to. After "She", the sentence before decides. */
function speaker(before: string, names: string): string {
  if (!names) return "Someone";
  const named = new RegExp(`(?<![\\p{L}\\p{N}])(${names})(?![\\p{L}\\p{N}])`, "iu");
  const sentences = before.split(/(?<=[.!?:"\u201d])\s+/).filter((part) => part.trim() && !/^["\u201c]/.test(part.trim()));
  for (const sentence of sentences.toReversed()) {
    const found = named.exec(sentence);
    const pronoun = PRONOUN.exec(sentence);
    if (found && (!pronoun || found.index < pronoun.index)) return found[1];
    // Someone heard but not in the cast, like a voice on the phone.
    const other = /^(\p{Lu}\p{L}+)['\u2019]s\b.*\bvoice\b/u.exec(sentence.trim());
    if (other) return other[1];
  }
  return "Someone";
}

/** Only the words, for reading aloud. */
export function tableRead(plan: EpisodePlan): string {
  const names = plan.cast.map((person) => escape(person.name)).join("|");
  return plan.shots
    .flatMap((shot, i) =>
      spokenWords(shot.prompt)
        ? [...shot.prompt.matchAll(/["\u201c]([^"\u201c\u201d]+)["\u201d]/g)].map(
            (match) => `Shot ${i + 1}. ${speaker(shot.prompt.slice(0, match.index), names)}: ${match[1].trim()}`,
          )
        : [],
    )
    .join("\n");
}

const text = (value: unknown, max = 400): string =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
const record = (value: unknown) => (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
const list = (value: unknown) => (Array.isArray(value) ? value : []).map(record);
const shotNumber = (value: unknown) => Math.max(0, Math.round(Number(value)) || 0);

export function toApproaches(raw: unknown): Approach[] {
  return list(record(raw).approaches)
    .map((item) => ({
      name: text(item.name, 80), opening: text(item.opening), want: text(item.want), loss: text(item.loss),
      secret: text(item.secret), turn: text(item.turn), ending: text(item.ending), why: text(item.why),
    }))
    .filter((item) => item.opening && item.want && item.turn && item.ending)
    .slice(0, 5);
}

/** The picker never knows which one was written first. `order` maps what it saw to the original. */
export function shuffled<T>(items: T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function toViewer(raw: unknown): Viewer {
  const input = record(raw);
  return {
    who: text(input.who), wants: text(input.wants), matters: text(input.matters), fears: text(input.fears),
    moments: list(input.moments)
      .map((item) => ({ shot: shotNumber(item.shot), thinks: text(item.thinks), lost: text(item.lost), bored: item.bored === true }))
      .slice(0, 15),
    next: (["yes", "maybe", "no"] as const).find((value) => value === input.next) ?? "no",
    best: text(input.best),
  };
}

export const toLineNotes = (raw: unknown): LineNote[] =>
  list(record(raw).lines)
    .map((item) => ({ shot: shotNumber(item.shot), line: text(item.line, 240), fault: text(item.fault, 240) }))
    .filter((item) => item.line && item.fault)
    .slice(0, 12);

/** Cleans a test, from the critic or from the page's copy. */
export function toScriptTest(raw: unknown, viewer?: Viewer, lines?: LineNote[]): ScriptTest {
  const input = record(raw);
  const understood = record(input.understood);
  return {
    viewer: viewer ?? toViewer(input.viewer),
    understood: { wants: understood.wants === true, matters: understood.matters === true, fears: understood.fears === true },
    notes: list(input.notes)
      .map((item) => ({ shot: shotNumber(item.shot), problem: text(item.problem), serious: item.serious === true }))
      .filter((item) => item.problem)
      .slice(0, 10),
    lines: lines ?? toLineNotes(input),
  };
}

const clear = (test: ScriptTest) => Object.values(test.understood).filter(Boolean).length;
const serious = (test: ScriptTest) => test.notes.filter((note) => note.serious).length;

/** A script goes on to the user when a stranger followed it and nothing serious is left. */
export const passes = (test: ScriptTest): boolean => clear(test) === 3 && serious(test) === 0;

/** A rewrite is never kept if strangers follow it less well. Otherwise a viewer who saw both, unlabelled, decides: fewer complaints is not the same as better. */
export function isBetter(next: ScriptTest, old: ScriptTest, preferred: boolean | null): boolean {
  if (clear(next) < clear(old)) return false;
  return preferred ?? (clear(next) > clear(old) || serious(next) < serious(old));
}

/** What the page tells the user about the last test, in plain words. */
export function openProblems(test: ScriptTest): string[] {
  return [
    ...(test.understood.wants ? [] : ["A first-time viewer could not say what the main person wants."]),
    ...(test.understood.matters ? [] : ["A first-time viewer could not say why it matters."]),
    ...(test.understood.fears ? [] : ["A first-time viewer did not know what to fear or hope for next."]),
    ...test.notes.filter((note) => note.serious).map((note) => note.problem),
  ];
}

const STRING = { type: "string" };
const object = (properties: Record<string, unknown>) => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false,
});
const array = (items: unknown) => ({ type: "array", items });
const INT = { type: "integer" };
const BOOL = { type: "boolean" };
export const APPROACH_SCHEMA = object({
  approaches: array(object({ name: STRING, opening: STRING, want: STRING, loss: STRING, secret: STRING, turn: STRING, ending: STRING, why: STRING })),
});
export const PICK_SCHEMA = object({ best: INT, second: INT, reason: STRING, borrow: STRING, risk: STRING });
export const VIEWER_SCHEMA = object({
  moments: array(object({ shot: INT, thinks: STRING, lost: STRING, bored: BOOL })),
  who: STRING, wants: STRING, matters: STRING, fears: STRING, next: { type: "string", enum: ["yes", "maybe", "no"] }, best: STRING,
});
export const COMPARE_SCHEMA = object({ first: STRING, second: STRING, better: INT, reason: STRING });
export const LINES_SCHEMA = object({ lines: array(object({ shot: INT, line: STRING, fault: STRING })) });
export const CRITIC_SCHEMA = object({
  understood: object({ wants: BOOL, matters: BOOL, fears: BOOL }),
  notes: array(object({ shot: INT, problem: STRING, serious: BOOL })),
});
export const SEASON_NOTES_SCHEMA = object({ problems: array(STRING) });
