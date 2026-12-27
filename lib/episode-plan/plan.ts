import { GRADES, toBible, type SeriesBible } from "@/lib/episode-plan/series";
import { CHECK_USD } from "@/lib/film/clip-review";
import { soundUsd } from "@/lib/film/sound-plan";
import { blockingOf, continuesShot, withoutBlocking, writeBlocking } from "@/lib/production/blocking";
import { mentionsName } from "@/lib/production/name-match";
import { EDIT_USD } from "@/lib/film/edit-rules";
import { REVIEW_USD } from "@/lib/review/rules";

/** The one-screen plan for an episode. Pure code: used by the server, the page and tests. */
export type PlanPerson = { name: string; description: string; wardrobe: string; voice: string };
export type PlanPlace = { name: string; description: string };
export const BEATS = ["hook", "rising", "turn", "cliffhanger"] as const;
export type Beat = (typeof BEATS)[number];
export type PlanShot = {
  beat: Beat;
  title: string;
  prompt: string;
  seconds: number;
  people: string[];
  place: string;
};
/** How the idea or script was turned into an episode. `hook` is its opening and `cliffhanger` its ending; the names are kept for saved work. */
export type Adaptation = { hook: string; cliffhanger: string; kept: string[]; changed: string[] };
export type EpisodePlan = {
  showTitle: string;
  title: string;
  logline: string;
  cast: PlanPerson[];
  places: PlanPlace[];
  shots: PlanShot[];
  /** Empty when the show already has its own look and sound. */
  bible: SeriesBible;
  adaptation: Adaptation;
};

export const MIN_SHOT_SECONDS = 5;
export const MAX_SHOT_SECONDS = 20;
export const MAX_SHOTS = 15;
export const MAX_NEW_CAST = 6;
export const MAX_NEW_PLACES = 6;
/** The cheaper picture model is only fast enough for three people at once. The rest use the main one. */
export const CHEAP_ANGLE_PEOPLE = 3;

/** Headshot plus five angles. */
export const PICTURES_PER_PERSON = 6;

const text = (value: unknown, max: number): string =>
  typeof value === "string" ? value.replace(/\s+\n/g, "\n").trim().slice(0, max) : "";
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    : [];
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function unique<T extends { name: string }>(items: T[]): T[] {
  return items.filter((item, i) => item.name && items.findIndex((o) => same(o.name, item.name)) === i);
}

/** Clean untrusted input: the AI's answer, or the page's edited copy. Throws plain messages. */
export function normalizePlan(
  raw: unknown,
  known: { people: string[]; places: string[] },
): EpisodePlan {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const spell = (name: string, names: string[]) => names.find((n) => same(n, name)) ?? name;

  const cast = unique(
    list(input.cast).map((person) => ({
      name: spell(text(person.name, 60), known.people),
      description: text(person.description, 800),
      wardrobe: text(person.wardrobe, 300).replace(/\s+/g, " "),
      voice: text(person.voice, 200),
    })),
  );
  const places = unique(
    list(input.places).map((place) => ({
      name: spell(text(place.name, 80), known.places),
      description: text(place.description, 800),
    })),
  );

  const shots = list(input.shots).slice(0, MAX_SHOTS).map((shot, index) => {
    const people = (Array.isArray(shot.people) ? shot.people : [])
      .map((name) => spell(text(name, 60), [...cast.map((p) => p.name), ...known.people]))
      .filter(Boolean);
    const place = spell(text(shot.place, 80), [...places.map((p) => p.name), ...known.places]);
    let prompt = text(shot.prompt, 4000);
    if (!prompt) throw new Error(`Shot ${index + 1} has no description.`);
    // The studio finds each shot's pictures by name, so every name must be in the text.
    const absent = people.filter((name) => !mentionsName(prompt, name));
    if (absent.length) prompt = `With ${absent.join(" and ")}. ${prompt}`;
    if (place && !mentionsName(prompt, place)) prompt = `Location: ${place}. ${prompt}`;
    // The answer has its own fields for these. On the page they are lines in the shot's text.
    const blocking = text(shot.blocking, 500);
    prompt = writeBlocking(
      prompt,
      blocking || blockingOf(prompt),
      index > 0 && (shot.continues === true || (!blocking && continuesShot(prompt))),
    );
    const seconds = Math.round(Number(shot.seconds));
    return {
      beat: BEATS.find((beat) => beat === shot.beat) ?? "rising",
      title: text(shot.title, 80) || `Shot ${index + 1}`,
      prompt,
      seconds: Math.min(MAX_SHOT_SECONDS, Math.max(MIN_SHOT_SECONDS, seconds || 10)),
      people: [...new Set(people)],
      place,
    };
  });
  if (!shots.length) throw new Error("The plan has no shots. Try again with a little more detail.");

  for (const shot of shots) {
    for (const name of shot.people) {
      if (!cast.some((p) => same(p.name, name))) cast.push({ name, description: "", wardrobe: "", voice: "" });
    }
    if (shot.place && !places.some((p) => same(p.name, shot.place))) {
      places.push({ name: shot.place, description: "" });
    }
  }
  // Pictures cost money, so skip anyone who never appears.
  const usedCast = cast.filter((p) => shots.some((s) => mentionsName(s.prompt, p.name)));
  const usedPlaces = places.filter((p) => shots.some((s) => mentionsName(s.prompt, p.name)));
  if (newOnes(usedCast, known.people).length > MAX_NEW_CAST) {
    throw new Error(`Keep it to ${MAX_NEW_CAST} new characters in one episode.`);
  }
  if (newOnes(usedPlaces, known.places).length > MAX_NEW_PLACES) {
    throw new Error(`Keep it to ${MAX_NEW_PLACES} new places in one episode.`);
  }
  const story = (input.adaptation && typeof input.adaptation === "object" ? input.adaptation : {}) as Record<
    string,
    unknown
  >;
  const lines = (value: unknown) =>
    (Array.isArray(value) ? value : []).map((item) => text(item, 240)).filter(Boolean).slice(0, 6);
  return {
    showTitle: text(input.showTitle, 120),
    title: text(input.title, 120) || "Untitled episode",
    logline: text(input.logline, 400),
    cast: usedCast,
    places: usedPlaces,
    shots,
    bible: toBible(input.bible),
    adaptation: {
      hook: text(story.hook, 300),
      cliffhanger: text(story.cliffhanger, 300),
      kept: lines(story.kept),
      changed: lines(story.changed),
    },
  };
}

export function newOnes<T extends { name: string }>(items: T[], known: string[]): T[] {
  return items.filter((item) => !known.some((name) => same(name, item.name)));
}

export function planSeconds(plan: Pick<EpisodePlan, "shots">): number {
  return plan.shots.reduce((sum, shot) => sum + shot.seconds, 0);
}

/** Real provider dollars for one clean run, before any remakes. */
export function planCost(
  plan: EpisodePlan,
  known: { people: string[]; places: string[] },
  price: { videoPerSecond: number; perPicture: number; perAngle: number },
): { video: number; pictures: number; pictureCount: number; finish: number; total: number } {
  const people = newOnes(plan.cast, known.people).length;
  const places = newOnes(plan.places, known.places).length;
  const pictureCount = people * PICTURES_PER_PERSON + places;
  const video = planSeconds(plan) * price.videoPerSecond;
  const cheap = Math.min(people, CHEAP_ANGLE_PEOPLE);
  const pictures =
    (people + places) * price.perPicture +
    (PICTURES_PER_PERSON - 1) * (cheap * price.perAngle + (people - cheap) * price.perPicture);
  // The edit, music, room sound, one check per clip, then Exec note.
  const finish = EDIT_USD + soundUsd(planSeconds(plan)) + plan.shots.length * CHECK_USD + REVIEW_USD;
  return { video, pictures, pictureCount, finish, total: video + pictures + finish };
}

const STRING = { type: "string" };
const strings = { type: "array", items: STRING };
const object = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
/**
 * The exact shape of every answer, enforced by the AI service, so quoted dialogue cannot break it.
 * The writer and the story editor share it: a different shape would lose the cached screenplay.
 */
export const PLAN_SCHEMA = object({
  showTitle: STRING,
  title: STRING,
  logline: STRING,
  fixes: strings,
  adaptation: object({ hook: STRING, cliffhanger: STRING, kept: strings, changed: strings }),
  bible: object({
    synopsis: STRING,
    look: STRING,
    grade: { type: "string", enum: [...GRADES] },
    music: STRING,
    sound: STRING,
    outline: { type: "array", items: object({ title: STRING, logline: STRING }) },
  }),
  cast: {
    type: "array",
    items: object({ name: STRING, description: STRING, wardrobe: STRING, voice: STRING }),
  },
  places: { type: "array", items: object({ name: STRING, description: STRING }) },
  shots: {
    type: "array",
    items: object({
      number: { type: "integer" },
      title: STRING,
      beat: { type: "string", enum: [...BEATS] },
      seconds: { type: "number" },
      people: strings,
      place: STRING,
      prompt: STRING,
      blocking: STRING,
      continues: { type: "boolean" },
    }),
  },
});

/** The AI is asked for JSON only, but may still wrap it in a code fence or a sentence. */
export function parsePlanJson(answer: string): unknown {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The plan came back unreadable. Try again.");
  try {
    return JSON.parse(answer.slice(start, end + 1));
  } catch {
    throw new Error("The plan came back unreadable. Try again.");
  }
}

const VOICE = /\s*Voice: ([^\n]*)$/;
const WEARS = /\s*Wears: ([^\n]*)$/;
/** Clothes and voice are kept as the last lines of the description. */
export function joinVoice(person: PlanPerson): string {
  return [
    person.description,
    person.wardrobe ? `Wears: ${person.wardrobe}` : "",
    person.voice ? `Voice: ${person.voice}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
export function splitVoice(description: string): { look: string; wardrobe: string; voice: string } {
  const rest = description.replace(VOICE, "");
  return {
    look: rest.replace(WEARS, "").trim(),
    wardrobe: rest.match(WEARS)?.[1] ?? "",
    voice: description.match(VOICE)?.[1] ?? "",
  };
}

/** Each clip is made alone, so clothes and the show's look are repeated in every one. */
export function finishPrompt(
  shot: Pick<PlanShot, "prompt">,
  wardrobe: Map<string, string>,
  look: string,
): string {
  let prompt = shot.prompt;
  for (const [name, clothes] of wardrobe) {
    if (clothes && mentionsName(shot.prompt, name) && !shot.prompt.includes(clothes)) {
      prompt += `\n${name} wears ${clothes}`;
    }
  }
  return look && !prompt.includes(look) ? `${prompt}\nLook: ${look}` : prompt;
}

/** Spoken words are the ones in quotes. */
export function spokenWords(prompt: string): number {
  return [...prompt.matchAll(/["\u201c]([^"\u201c\u201d]+)["\u201d]/g)].reduce(
    (sum, match) => sum + match[1].trim().split(/\s+/).length,
    0,
  );
}

/** Lines everyone has heard before. Only plain cases: the readers judge the rest. */
const CHEESY = [
  /\bno idea (?:who|what) you(?:'|\u2019)?re (?:dealing|messing)\b/i,
  /\b(?:this|that) changes everything\b/i,
  /\byou(?:(?:'|\u2019)ll| will) (?:pay for (?:this|that|what)|regret (?:this|that|it)|be sorry)\b/i,
  /\bnot the (?:same )?(?:girl|boy|man|woman|person) (?:you|i) (?:used to|once|knew|married)\b/i,
  /\b(?:it(?:'|\u2019)s|this is) (?:not over|far from over|only the beginning|just the beginning)\b/i,
  /\bgame (?:is )?over\b/i,
  /\bhow dare you\b/i,
  /\bdo you (?:even )?know who i am\b/i,
  /\bi(?:'|\u2019)ll make you (?:pay|suffer|regret)\b/i,
  /\byou(?:'|\u2019)ll never get away with\b/i,
  /\b(?:we|you) (?:need|have) to talk\b/i,
  /\bi can explain\b/i,
  /\bit(?:'|\u2019)s not what it looks like\b/i,
];
export function cheesyLines(prompt: string): string[] {
  return [...prompt.matchAll(/["\u201c]([^"\u201c\u201d]+)["\u201d]/g)].map((m) => m[1].trim()).filter((line) => CHEESY.some((rule) => rule.test(line)));
}

/** No episode is longer than this. */
export const MAX_EPISODE_SECONDS = 90;

/** Brings a long episode down to the limit, a second at a time, from the shots with the most quiet to spare. */
export function fitEpisode(plan: EpisodePlan): EpisodePlan {
  const seconds = plan.shots.map((shot) => shot.seconds);
  const words = plan.shots.map((shot) => spokenWords(shot.prompt) / 2.5);
  let over = planSeconds(plan) - MAX_EPISODE_SECONDS;
  while (over > 0) {
    const room = seconds.map((value, i) => (value > MIN_SHOT_SECONDS ? value - words[i] : -Infinity));
    const most = Math.max(...room);
    if (most === -Infinity) break;
    const cut = Math.min(1, over);
    const index = room.indexOf(most);
    seconds[index] = Math.max(MIN_SHOT_SECONDS, seconds[index] - cut);
    over = seconds.reduce((sum, value) => sum + value, 0) - MAX_EPISODE_SECONDS;
  }
  return { ...plan, shots: plan.shots.map((shot, i) => ({ ...shot, seconds: seconds[i] })) };
}

/** Things code can catch before the story editor reads the plan. */
export function storyProblems(plan: EpisodePlan): string[] {
  const problems: string[] = [];
  const seconds = planSeconds(plan);
  if (seconds < 60 || seconds > MAX_EPISODE_SECONDS) {
    problems.push(`The episode is ${seconds} seconds. It must be 60 to 90. If it is longer, cut or shorten shots.`);
  }
  if (plan.shots[0].beat !== "hook") problems.push("Shot 1 is not marked as the opening (hook).");
  if (plan.shots.at(-1)!.beat !== "cliffhanger") problems.push("The last shot is not marked as the ending (cliffhanger).");
  const seen = new Set<string>();
  plan.shots.forEach((shot, i) => {
    const n = i + 1;
    if (spokenWords(shot.prompt) > shot.seconds * 2.5) {
      problems.push(`Shot ${n} has too many spoken words for ${shot.seconds} seconds.`);
    }
    for (const line of cheesyLines(shot.prompt)) {
      problems.push(`Shot ${n} has a line heard in too many films: "${line}" Write what this person would really say, unless the user wrote it.`);
    }
    if (withoutBlocking(shot.prompt).length > 1800) problems.push(`Shot ${n} is too long. Keep it under 1500 characters.`);
    if (shot.place && shot.place !== plan.shots[i - 1]?.place && seen.has(shot.place)) {
      problems.push(`Shot ${n} goes back to ${shot.place}. Keep shots in one place together if the story allows.`);
    }
    seen.add(shot.place);
    const before = plan.shots[i - 1];
    if (shot.people.length && !blockingOf(shot.prompt)) {
      problems.push(`Shot ${n} does not say where people are. Fill in its blocking.`);
    }
    if (before && continuesShot(shot.prompt)) {
      if (shot.place !== before.place) {
        problems.push(`Shot ${n} is marked as carrying on from shot ${i}, but the place changes. Set continues to false, or keep the place.`);
      }
    } else if (before && shot.place === before.place && shot.people.some((name) => before.people.includes(name))) {
      problems.push(
        `Shot ${n} has the same place and people as shot ${i} but is not marked as carrying on. If no time passes, set continues to true and start from the positions shot ${i} ends on.`,
      );
    }
  });
  return problems;
}

/** Put the story editor's rewritten shots into the plan. Anyone or anywhere new is refused. */
export function applyReview(
  plan: EpisodePlan,
  raw: unknown,
  known: { people: string[]; places: string[] },
): { plan: EpisodePlan; fixes: string[] } {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const people = [...plan.cast.map((p) => p.name), ...known.people];
  const places = [...plan.places.map((p) => p.name), ...known.places];
  const shots: unknown[] = [...plan.shots];
  let changed = 0;
  for (const shot of list(input.shots)) {
    const index = Number(shot.number) - 1;
    const old = plan.shots[index];
    if (!old || !text(shot.prompt, 4000)) continue;
    const next = { ...old, ...shot } as PlanShot;
    // A rewrite that says nothing about positions keeps the ones it had.
    if (!text(shot.blocking, 500) && !blockingOf(next.prompt)) {
      next.prompt = writeBlocking(next.prompt, blockingOf(old.prompt), continuesShot(old.prompt));
    }
    const cast = Array.isArray(next.people) ? next.people : old.people;
    if (!cast.every((name) => people.some((known) => same(known, String(name))))) continue;
    if (!places.some((name) => same(name, String(next.place)))) continue;
    shots[index] = next;
    changed += 1;
  }
  // The editor leaves what it did not change empty, so only filled-in lines replace the writer's.
  const edited = (input.adaptation && typeof input.adaptation === "object" ? input.adaptation : {}) as Partial<Adaptation>;
  const story = {
    hook: text(edited.hook, 300) || plan.adaptation.hook,
    cliffhanger: text(edited.cliffhanger, 300) || plan.adaptation.cliffhanger,
  };
  const fixes = (Array.isArray(input.fixes) ? input.fixes : []).map((fix) => text(fix, 240)).filter(Boolean);
  if (!changed) return { plan, fixes: [] };
  return {
    plan: normalizePlan({ ...plan, shots, adaptation: { ...plan.adaptation, ...story } }, known),
    fixes: fixes.slice(0, 8),
  };
}
