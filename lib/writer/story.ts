/** A season's story: the page the scripts are written from. Pure code: used by the server, the page and tests. */
export type StoryPerson = {
  name: string;
  who: string;
  wants: string;
  needs: string;
  fears: string;
  hides: string;
  /** Why they think they are right. */
  believes: string;
  /** How they talk. */
  talks: string;
};
export type StoryEpisode = {
  title: string;
  logline: string;
  /** What in the episode before causes this one. */
  because: string;
  /** What the hero chooses, and what it costs. */
  choice: string;
  /** The one big turn. */
  turn: string;
  /** What viewers are left hoping for or afraid of. */
  leaves: string;
};
/** Something shown early that matters later. Numbers are episodes. */
export type StoryPayoff = { what: string; planted: number; paid: number };
export type SeasonStory = {
  question: string;
  ending: string;
  /** How the law, money, power or magic in this story works. */
  rules: string;
  /** What really happened before episode 1. */
  before: string;
  people: StoryPerson[];
  episodes: StoryEpisode[];
  payoffs: StoryPayoff[];
  /** Facts to check and things that were invented. */
  checks: string[];
};
export type ReaderNote = { reader: "logic" | "actor" | "stranger"; problem: string; fix: string };

export const MAX_STORY_EPISODES = 40;
export const MAX_STORY_PEOPLE = 8;
export const MAX_STORY_NOTES = 4_000;
export const READER_LABELS: Record<ReaderNote["reader"], string> = {
  logic: "Does it make sense",
  actor: "Do people act real",
  stranger: "Would a new viewer follow it",
};

const text = (value: unknown, max: number): string =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    : [];

/** Clean untrusted input: the database, the AI's answer or the page's copy. Null when there is no story in it. */
export function toStory(raw: unknown): SeasonStory | null {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const episodes = list(input.episodes)
    .slice(0, MAX_STORY_EPISODES)
    .map((item) => ({
      title: text(item.title, 120),
      logline: text(item.logline, 400),
      because: text(item.because, 300),
      choice: text(item.choice, 300),
      turn: text(item.turn, 300),
      leaves: text(item.leaves, 300),
    }))
    .filter((item) => item.title || item.logline);
  const question = text(input.question, 300);
  if (!question || !episodes.length) return null;
  const number = (value: unknown) => Math.max(0, Math.round(Number(value)) || 0);
  return {
    question,
    ending: text(input.ending, 600),
    rules: text(input.rules, 600),
    before: text(input.before, 900),
    people: list(input.people)
      .slice(0, MAX_STORY_PEOPLE)
      .map((item) => ({
        name: text(item.name, 60),
        who: text(item.who, 200),
        wants: text(item.wants, 240),
        needs: text(item.needs, 240),
        fears: text(item.fears, 240),
        hides: text(item.hides, 240),
        believes: text(item.believes, 240),
        talks: text(item.talks, 240),
      }))
      .filter((item) => item.name),
    episodes,
    payoffs: list(input.payoffs)
      .slice(0, 12)
      .map((item) => ({ what: text(item.what, 240), planted: number(item.planted), paid: number(item.paid) }))
      .filter((item) => item.what),
    checks: (Array.isArray(input.checks) ? input.checks : []).map((item) => text(item, 240)).filter(Boolean).slice(0, 10),
  };
}

export function toReaderNotes(raw: unknown): ReaderNote[] {
  return list(raw)
    .map((item) => ({
      reader: (["logic", "actor", "stranger"] as const).find((name) => name === item.reader) ?? "logic",
      problem: text(item.problem, 300),
      fix: text(item.fix, 300),
    }))
    .filter((item) => item.problem)
    .slice(0, 12);
}

/** The show's episode list comes from its story, so the two can never disagree. */
export const storyOutline = (story: SeasonStory) => story.episodes.map(({ title, logline }) => ({ title, logline }));

/** Gaps code can find before the readers start. */
export function storyGaps(story: SeasonStory): string[] {
  const gaps: string[] = [];
  const count = story.episodes.length;
  if (!story.ending) gaps.push("The season has no ending.");
  if (!story.people.length) gaps.push("Nobody in the story is described.");
  for (const person of story.people) {
    if (!person.wants) gaps.push(`${person.name} does not want anything.`);
    if (!person.believes) gaps.push(`${person.name} has no reason to think they are right.`);
  }
  story.episodes.forEach((episode, i) => {
    if (i > 0 && !episode.because) gaps.push(`Nothing causes episode ${i + 1}.`);
    if (!episode.choice) gaps.push(`Nobody makes a choice in episode ${i + 1}.`);
    if (!episode.turn) gaps.push(`Episode ${i + 1} has no turn.`);
  });
  for (const { what, planted, paid } of story.payoffs) {
    if (planted < 1 || paid < 1 || planted > count || paid > count) {
      gaps.push(`"${what}" points to an episode that does not exist.`);
    } else if (planted >= paid) {
      gaps.push(`"${what}" pays off in episode ${paid} but is only planted in episode ${planted}.`);
    }
  }
  return gaps;
}

const STRING = { type: "string" };
const strings = { type: "array", items: STRING };
const object = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
/** The writer and the readers share it: a different shape would lose the cached screenplay. */
export const STORY_SCHEMA = object({
  notes: {
    type: "array",
    items: object({ reader: { type: "string", enum: ["logic", "actor", "stranger"] }, problem: STRING, fix: STRING }),
  },
  story: object({
    before: STRING,
    people: {
      type: "array",
      items: object({
        name: STRING, who: STRING, wants: STRING, needs: STRING, fears: STRING, hides: STRING, believes: STRING, talks: STRING,
      }),
    },
    rules: STRING,
    question: STRING,
    ending: STRING,
    episodes: {
      type: "array",
      items: object({ title: STRING, because: STRING, choice: STRING, turn: STRING, leaves: STRING, logline: STRING }),
    },
    payoffs: {
      type: "array",
      items: object({ what: STRING, planted: { type: "integer" }, paid: { type: "integer" } }),
    },
    checks: strings,
  }),
});

type PastShot = { episode_id: string; title: string | null; prompt: string | null };
const LOOK_LINES = /^(?:Look|Blocking): .*$|^.{1,60} wears .*$|^Continues from the shot before\.$/gm;

/** What was really said and done so far. The newest episodes in full, older ones as titles and spoken lines. */
export function pastEpisodes(
  episodes: { id: string; title: string; summary: string }[],
  shots: PastShot[],
  max = 24_000,
): string {
  const parts: string[] = [];
  let left = max;
  for (let i = episodes.length - 1; i >= 0; i -= 1) {
    const { id, title, summary } = episodes[i];
    const mine = shots.filter((shot) => shot.episode_id === id);
    const recent = i >= episodes.length - 2;
    const body = mine
      .map((shot) => {
        const prompt = (shot.prompt ?? "").replace(LOOK_LINES, "").replace(/\n{2,}/g, "\n").trim();
        if (recent) return `${shot.title ?? ""}: ${prompt}`;
        const said = [...prompt.matchAll(/([\p{L}'-]+ says )?["\u201c]([^"\u201c\u201d]+)["\u201d]/gu)].map((m) => `${m[1] ?? ""}"${m[2]}"`);
        return `${shot.title ?? ""}: ${said.join(" ") || "(no words)"}`;
      })
      .join("\n");
    const head = `Episode ${i + 1}, ${title}. ${summary}`.trim();
    const part = `${head}\n${body}`.trim();
    // Out of room: the short line still says the episode happened.
    const fits = part.length <= left ? part : head.slice(0, 300);
    left = Math.max(0, left - fits.length);
    parts.unshift(fits);
  }
  return parts.join("\n\n");
}
