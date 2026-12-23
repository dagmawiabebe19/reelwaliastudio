import { mentionsName } from "@/lib/production/name-match";

/** The one-screen plan for an episode. Pure code: used by the server, the page and tests. */
export type PlanPerson = { name: string; description: string; voice: string };
export type PlanPlace = { name: string; description: string };
export type PlanShot = {
  title: string;
  prompt: string;
  seconds: number;
  people: string[];
  place: string;
};
export type EpisodePlan = {
  title: string;
  logline: string;
  cast: PlanPerson[];
  places: PlanPlace[];
  shots: PlanShot[];
};

export const MIN_SHOT_SECONDS = 5;
export const MAX_SHOT_SECONDS = 20;
export const MAX_SHOTS = 15;
export const MAX_NEW_CAST = 6;
export const MAX_NEW_PLACES = 6;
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
    const seconds = Math.round(Number(shot.seconds));
    return {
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
      if (!cast.some((p) => same(p.name, name))) cast.push({ name, description: "", voice: "" });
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
  return {
    title: text(input.title, 120) || "Untitled episode",
    logline: text(input.logline, 400),
    cast: usedCast,
    places: usedPlaces,
    shots,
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
  price: { videoPerSecond: number; perPicture: number },
): { video: number; pictures: number; pictureCount: number; total: number } {
  const pictureCount =
    newOnes(plan.cast, known.people).length * PICTURES_PER_PERSON +
    newOnes(plan.places, known.places).length;
  const video = planSeconds(plan) * price.videoPerSecond;
  const pictures = pictureCount * price.perPicture;
  return { video, pictures, pictureCount, total: video + pictures };
}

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
/** A character's voice is kept as the last line of the description. */
export function joinVoice(person: PlanPerson): string {
  return person.voice ? `${person.description}\nVoice: ${person.voice}` : person.description;
}
export function splitVoice(description: string): { look: string; voice: string } {
  return { look: description.replace(VOICE, "").trim(), voice: description.match(VOICE)?.[1] ?? "" };
}
