import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import { DEFAULT_ANTHROPIC_MODEL } from "@/lib/ai/anthropic-models";
import { withCredits } from "@/lib/credits/meter";
import {
  copilotTurnCreditsFromUsage,
  copilotTurnUsdFromUsage,
  usdToCredits,
} from "@/lib/credits/pricing";
import { listIngredientsBySeries } from "@/lib/db/ingredients";
import { listPriorEpisodeSummaries } from "@/lib/db/episodes";
import { getSeries } from "@/lib/db/series";
import { getSeriesMemoryMarkdown } from "@/lib/db/series-memory";
import { normalizePlan, parsePlanJson, type EpisodePlan } from "@/lib/episode-plan/plan";

export const MAX_SCRIPT_CHARS = 30_000;
const MAX_OUTPUT_TOKENS = 8000;

const SYSTEM = `You plan short AI-made drama episodes. Turn the user's idea or script into a plan one person can film with an AI video model that makes 5 to 20 second clips with speech and sound.

Answer with one JSON object and nothing else:
{"title": string, "logline": string,
 "cast": [{"name": string, "description": string, "voice": string}],
 "places": [{"name": string, "description": string}],
 "shots": [{"title": string, "seconds": number, "people": [string], "place": string, "prompt": string}]}

Story
- If it is a script, keep its story and its dialogue. If it is an idea, write the episode: hook in the first 3 seconds, one clear conflict, a cliffhanger at the end.
- Total length 60 to 90 seconds, unless the user asks for another length. Use 4 to 8 shots of 10 to 20 seconds. Never many tiny clips.
- Keep to 1 or 2 places and at most 4 people. Keep shots in the same place next to each other.
- About 2 spoken words per second at most.

Cast and places
- Reuse the existing cast and places whenever they fit, with exactly the same names. Only add someone or somewhere new when the story needs it.
- description of a person: age, gender, ethnicity, face, hair, build. Only how they look. Characters must be adults unless the script says otherwise.
- voice: pitch, pace and accent in under 12 words.
- description of a place: what the empty room or location looks like, with light and colours. No people.
- Give people short distinct first names and places short distinct names.

Each shot prompt (this is all the video model sees)
- Under 1500 characters. Present tense. Use each person's and the place's exact name.
- Say what each person wears, in the same words in every shot, so clothes don't change.
- Describe action in order, camera framing and movement, light and mood. A shot may contain 2 or 3 camera angles.
- Write speech as: Name says "words". When someone speaks, repeat their voice description in the same words each time.
- Include sound effects and room sound. No background music. No on-screen text or captions.
- Never refer to other shots or earlier events by "again" or "same as before".`;

/** Paid (a few cents): ask the AI for a plan. Charged once, and only if it answers. */
export async function writeEpisodePlan(input: {
  userId: string;
  source: string;
  seriesId: string | null;
  film: boolean;
}): Promise<{ plan: EpisodePlan; usd: number }> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) throw new Error("Writing needs ANTHROPIC_API_KEY.");

  const [series, ingredients, memory, prior] = input.seriesId
    ? await Promise.all([
        getSeries(input.seriesId),
        listIngredientsBySeries(input.seriesId),
        getSeriesMemoryMarkdown(input.seriesId),
        listPriorEpisodeSummaries(input.seriesId, 1_000_000),
      ])
    : [null, [], "", []];
  const people = ingredients.filter((item) => item.kind === "character");
  const places = ingredients.filter((item) => item.kind === "location");
  const describe = (items: typeof ingredients) =>
    items.map((item) => `- ${item.name}: ${(item.description ?? "").slice(0, 500)}`).join("\n") ||
    "(none yet)";

  const context = [
    series ? `Show: ${series.title}` : "This is a new show.",
    input.film ? "Format: wide 16:9 film." : "Format: vertical 9:16 for phones. Frame people close.",
    series?.brief_markdown ? `Show notes:\n${series.brief_markdown.slice(0, 4000)}` : "",
    memory ? `What to remember:\n${memory.slice(0, 4000)}` : "",
    prior.length ? `Earlier episodes:\n${JSON.stringify(prior).slice(0, 6000)}` : "",
    `Existing cast:\n${describe(people)}`,
    `Existing places:\n${describe(places)}`,
    `Idea or script:\n<source>\n${input.source}\n</source>`,
  ]
    .filter(Boolean)
    .join("\n\n");

  // Reserve for the longest possible answer; only what is used is charged.
  const reserve = usdToCredits(
    copilotTurnUsdFromUsage(DEFAULT_ANTHROPIC_MODEL, {
      input_tokens: Math.ceil((SYSTEM.length + context.length) / 3),
      output_tokens: MAX_OUTPUT_TOKENS,
    }),
  );
  let usd = 0;
  const answer = await withCredits(
    input.userId,
    reserve,
    `episode-plan:${crypto.randomUUID()}`,
    async () => {
      const response = await new Anthropic({ apiKey }).messages.create({
        model: DEFAULT_ANTHROPIC_MODEL,
        max_tokens: MAX_OUTPUT_TOKENS,
        system: SYSTEM,
        messages: [{ role: "user", content: context }],
      });
      usd = copilotTurnUsdFromUsage(DEFAULT_ANTHROPIC_MODEL, response.usage);
      const result = response.content.map((b) => (b.type === "text" ? b.text : "")).join("");
      return {
        result: response.stop_reason === "max_tokens" ? "" : result,
        actualCredits: Math.max(
          1,
          copilotTurnCreditsFromUsage(DEFAULT_ANTHROPIC_MODEL, response.usage),
        ),
      };
    },
  );
  if (!answer) throw new Error("This is too long for one episode. Paste one episode at a time.");
  return {
    plan: normalizePlan(parsePlanJson(answer), {
      people: people.map((item) => item.name),
      places: places.map((item) => item.name),
    }),
    usd,
  };
}
