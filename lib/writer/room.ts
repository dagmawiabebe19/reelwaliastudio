import "server-only";

import { normalizePlan, parsePlanJson, type EpisodePlan } from "@/lib/episode-plan/plan";
import { loadScript } from "@/lib/episode-plan/saved-script";
import { askWriter, loadShow, sourceText, storyText, type StoryInput } from "@/lib/episode-plan/write";
import {
  APPROACHES_SYSTEM, COMPARE_SYSTEM, CRITIC_SYSTEM, LINES_SYSTEM, PICK_SYSTEM, SEASON_CRITIC_SYSTEM, VIEWER_SYSTEM,
} from "@/lib/writer/prompts";
import {
  APPROACH_SCHEMA, COMPARE_SCHEMA, CRITIC_SCHEMA, LINES_SCHEMA, onScreen, PICK_SCHEMA, SEASON_NOTES_SCHEMA, shuffled, tableRead,
  toApproaches, toLineNotes, toScriptTest, toViewer, VIEWER_SCHEMA, type ScriptTest,
} from "@/lib/writer/screen";
import { storyGaps, toStory } from "@/lib/writer/story";

/** Two of these fit in one page request. */
const HALF_MS = 135_000;
type EpisodeInput = Omit<StoryInput, "title"> & { story: unknown };

const parsed = (answer: string, problem: string): unknown => {
  if (!answer) throw new Error(problem);
  return parsePlanJson(answer);
};

/** Four ways to tell it, put in order by someone who did not write them. An episode is then written in full from the best two. */
export async function chooseApproach(
  input: EpisodeInput & { for: "season" | "episode" },
): Promise<{ approach: string; second: string; reason: string; usd: number }> {
  const [{ context, story, made }, script] = await Promise.all([
    loadShow(input.userId, input.seriesId, input.film, input.anime, input.story),
    input.seriesId ? loadScript(input.seriesId) : input.script,
  ]);
  const episode = input.for === "episode";
  const source = sourceText(input.source, script);
  const ideas = await askWriter({
    userId: input.userId,
    job: `${input.for}-approaches`,
    system: APPROACHES_SYSTEM[input.for],
    script,
    schema: APPROACH_SCHEMA,
    timeoutMs: HALF_MS,
    context: [context, episode ? storyText(story, made) : "", source].filter(Boolean).join("\n\n"),
  });
  const options = shuffled(toApproaches(parsed(ideas.answer, "The writer did not finish its first ideas. Try again.")));
  if (!options.length) throw new Error("The writer did not finish its first ideas. Try again.");
  const show = (index: number) => {
    const { name, opening, want, loss, secret, turn, ending } = options[index];
    return JSON.stringify({ name, opening, want, loss, secret, turn, ending });
  };
  // A failed pick still leaves a good version to write from.
  const pick = await askWriter({
    userId: input.userId,
    job: `${input.for}-pick`,
    system: PICK_SYSTEM,
    script: "",
    schema: PICK_SCHEMA,
    reader: true,
    timeoutMs: HALF_MS,
    context: [
      source,
      episode ? storyText(story, made) : "",
      options.map((_, i) => `Version ${i + 1}:\n${show(i)}`).join("\n\n"),
    ].filter(Boolean).join("\n\n"),
  }).catch(() => null);
  const choice = (pick?.answer ? parsePlanJson(pick.answer) : {}) as { best?: number; second?: number; reason?: string; borrow?: string; risk?: string };
  const best = options[Number(choice.best) - 1] ? Number(choice.best) - 1 : 0;
  const second = options[Number(choice.second) - 1] ? Number(choice.second) - 1 : -1;
  return {
    second: episode && second >= 0 && second !== best ? show(second) : "",
    approach: [
      show(best),
      choice.borrow ? `Worth borrowing from another version: ${choice.borrow}` : "",
      choice.risk ? `Its risk: ${choice.risk}` : "",
    ].filter(Boolean).join("\n"),
    reason: String(choice.reason ?? "").slice(0, 300),
    usd: ideas.usd + (pick?.usd ?? 0),
  };
}

/** A sceptical reader of the season. It finds problems and never fixes them. */
export async function readSeason(input: EpisodeInput): Promise<{ problems: string[]; usd: number }> {
  const story = toStory(input.story);
  if (!story) throw new Error("There is no story to check yet.");
  const [{ context }, script] = await Promise.all([
    loadShow(input.userId, input.seriesId, input.film, input.anime),
    input.seriesId ? loadScript(input.seriesId) : input.script,
  ]);
  const { answer, usd } = await askWriter({
    userId: input.userId,
    job: "season-critic",
    system: SEASON_CRITIC_SYSTEM,
    script,
    schema: SEASON_NOTES_SCHEMA,
    reader: true,
    context: [
      context,
      sourceText(input.source, script),
      `The season story:\n${JSON.stringify(story)}`,
      `Gaps found by the software:\n${storyGaps(story).map((gap) => `- ${gap}`).join("\n") || "(none)"}`,
    ].join("\n\n"),
  });
  const { problems } = parsed(answer, "The story check did not finish. Your story is unchanged.") as { problems?: unknown };
  return {
    problems: (Array.isArray(problems) ? problems : []).filter((item): item is string => typeof item === "string").map((item) => item.slice(0, 400)).slice(0, 6),
    usd,
  };
}

/** Someone who does not know which is which watches both and says which one they would carry on with. */
export async function comparePlans(input: EpisodeInput & { plan: unknown; other: unknown }): Promise<{ better: "plan" | "other"; reason: string; usd: number }> {
  const { known, looks } = await loadShow(input.userId, input.seriesId, input.film, input.anime, input.story);
  const pair = shuffled([
    { key: "plan" as const, plan: normalizePlan(input.plan, known) },
    { key: "other" as const, plan: normalizePlan(input.other, known) },
  ]);
  const { answer, usd } = await askWriter({
    userId: input.userId,
    job: "episode-compare",
    system: COMPARE_SYSTEM,
    script: "",
    schema: COMPARE_SCHEMA,
    reader: true,
    context: pair.map((item, i) => `Version ${i + 1}:\n${onScreen(item.plan, looks)}`).join("\n\n=====\n\n"),
  });
  const choice = parsed(answer, "The two versions could not be compared.") as { better?: unknown; reason?: unknown };
  const winner = pair[Number(choice.better) - 1];
  if (!winner) throw new Error("The two versions could not be compared.");
  return { better: winner.key, reason: String(choice.reason ?? "").slice(0, 300), usd };
}

/** A stranger watches, an actor reads the lines, then an editor compares what got through with what was meant. */
export async function testEpisodePlan(input: EpisodeInput & { plan: unknown }): Promise<{ test: ScriptTest; usd: number }> {
  const [{ context, known, looks, story, made }, script] = await Promise.all([
    loadShow(input.userId, input.seriesId, input.film, input.anime, input.story),
    input.seriesId ? loadScript(input.seriesId) : input.script,
  ]);
  const plan: EpisodePlan = normalizePlan(input.plan, known);
  const ask = (job: string, system: string, schema: Record<string, unknown>, text: string, screenplay = "") =>
    askWriter({ userId: input.userId, job, system, schema, context: text, script: screenplay, reader: true, timeoutMs: HALF_MS });
  const spoken = tableRead(plan);
  const [watched, read] = await Promise.all([
    ask("episode-viewer", VIEWER_SYSTEM, VIEWER_SCHEMA, onScreen(plan, looks)),
    spoken ? ask("episode-lines", LINES_SYSTEM, LINES_SCHEMA, spoken) : null,
  ]);
  const viewer = toViewer(parsed(watched.answer, "The first-time viewer did not finish."));
  const lines = read?.answer ? toLineNotes(parsePlanJson(read.answer)) : [];
  const judged = await ask(
    "episode-critic",
    CRITIC_SYSTEM,
    CRITIC_SCHEMA,
    [
      context,
      sourceText(input.source, script),
      storyText(story, made),
      `The script:\n${JSON.stringify({ ...plan, bible: undefined, shots: plan.shots.map((shot, i) => ({ number: i + 1, ...shot })) })}`,
      `What someone who saw only the screen said:\n${JSON.stringify(viewer)}`,
    ].join("\n\n"),
    script,
  );
  return {
    test: toScriptTest(parsed(judged.answer, "The story editor did not finish."), viewer, lines),
    usd: watched.usd + (read?.usd ?? 0) + judged.usd,
  };
}
