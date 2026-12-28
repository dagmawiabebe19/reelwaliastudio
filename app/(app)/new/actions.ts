"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { getActiveUserId } from "@/lib/auth/getUser";
import { formatActionError } from "@/lib/credits/action-result";
import { createEpisode } from "@/lib/db/episodes";
import { createIngredient, listIngredientsBySeries, verifySeriesOwnership } from "@/lib/db/ingredients";
import { createProject, listProjects } from "@/lib/db/projects";
import { createScenesBatch } from "@/lib/db/scenes";
import { createScreenplay } from "@/lib/db/screenplays";
import { createSeries, getSeries, slugifyTitle, updateSeries } from "@/lib/db/series";
import { makeMissingPictures } from "@/lib/episode-plan/pictures";
import { finishPrompt, joinVoice, MAX_EPISODE_SECONDS, newOnes, normalizePlan, planSeconds, splitVoice } from "@/lib/episode-plan/plan";
import { toBible } from "@/lib/episode-plan/series";
import { MAX_SCREENPLAY_CHARS, MAX_SOURCE_CHARS } from "@/lib/episode-plan/screenplay";
import { storeScript } from "@/lib/episode-plan/saved-script";
import { checkSeasonStory, rewriteEpisodePlan, writeEpisodePlan, writeSeasonStory } from "@/lib/episode-plan/write";
import { assertSeriesBuilderReady } from "@/lib/film/store";
import { checkRateLimit } from "@/lib/rate-limit";
import { runScreenplayParse } from "@/lib/screenplay/parse-job";
import { resolveActLabelForEpisode } from "@/lib/storyboard/episode-buckets";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseUuid } from "@/lib/validation/uuid";
import { chooseApproach, comparePlans, readSeason, testEpisodePlan } from "@/lib/writer/room";
import { toScriptTest } from "@/lib/writer/screen";
import { storyOutline, toStory } from "@/lib/writer/story";

type WriteInput = {
  seriesId: string | null;
  film: boolean;
  anime: boolean;
  source: string;
  title: string;
  /** The uploaded screenplay's words. A show that exists uses its saved one. */
  script: string;
};

/** Checks who is asking and what they sent, before anything is paid for. */
async function readRequest(input: WriteInput, job: string) {
  const userId = await getActiveUserId();
  const source = String(input.source ?? "").trim();
  const script = String(input.script ?? "").trim();
  if (!input.seriesId && !script && source.length < 20) {
    throw new Error("Write at least a sentence or two about your story.");
  }
  if (source.length > MAX_SOURCE_CHARS) {
    throw new Error("This is too long for one episode. Paste one episode at a time, or upload the PDF.");
  }
  if (script.length > MAX_SCREENPLAY_CHARS) {
    throw new Error("This script is too long. Split it into parts of about 150 pages.");
  }
  if (input.seriesId) {
    parseUuid(input.seriesId, "seriesId");
    await verifySeriesOwnership(input.seriesId);
  }
  if (!checkRateLimit(`${job}:${userId}`, 5, 60_000).ok) {
    throw new Error("Too many requests. Wait a minute and try again.");
  }
  return {
    userId,
    source,
    title: String(input.title ?? "").trim().slice(0, 120),
    script,
    seriesId: input.seriesId,
    film: Boolean(input.film),
    anime: input.anime === true,
  };
}

/** Before the season or an episode is written: four ways to tell it, one picked by someone who did not write them. */
export async function chooseApproachAction(input: WriteInput & { story: unknown; for: "season" | "episode" }) {
  try {
    const job = input.for === "season" ? "season" : "episode";
    const request = await readRequest(input, `${job}-approach`);
    return await chooseApproach({ ...request, story: input.story, for: job });
  } catch (error) {
    return formatActionError(error, "The first ideas could not be written.");
  }
}

const approachText = (value: unknown) => String(value ?? "").slice(0, 6000);

/** ReelWalia Writer: the season's story. */
export async function writeStoryAction(input: WriteInput & { approach: string }) {
  try {
    const request = await readRequest(input, "season-story");
    return await writeSeasonStory({ ...request, approach: approachText(input.approach) });
  } catch (error) {
    return formatActionError(error, "The story could not be written.");
  }
}

/** A reader who did not write the season says what does not make sense. Nothing is changed yet. */
export async function readStoryAction(input: WriteInput & { story: unknown }) {
  try {
    const request = await readRequest(input, "season-critic");
    return await readSeason({ ...request, story: input.story });
  } catch (error) {
    return formatActionError(error, "The story check could not run.");
  }
}

/** The writer answers those problems, or the user's own notes. */
export async function checkStoryAction(input: WriteInput & { story: unknown; notes: string; problems: string[] }) {
  try {
    const request = await readRequest(input, "season-check");
    const problems = (Array.isArray(input.problems) ? input.problems : []).map((item) => String(item).slice(0, 400)).slice(0, 6);
    return await checkSeasonStory({ ...request, story: input.story, notes: String(input.notes ?? "").trim(), problems });
  } catch (error) {
    return formatActionError(error, "The story check could not run.");
  }
}

export async function writePlanAction(input: WriteInput & { story: unknown; approach: string }) {
  try {
    const request = await readRequest(input, "episode-plan");
    return await writeEpisodePlan({ ...request, story: input.story, approach: approachText(input.approach) });
  } catch (error) {
    return formatActionError(error, "The plan could not be written.");
  }
}

/** A first-time viewer, a table read and an editor. They change nothing. */
export async function testPlanAction(input: WriteInput & { story: unknown; plan: unknown }) {
  try {
    const request = await readRequest(input, "episode-test");
    return await testEpisodePlan({ ...request, story: input.story, plan: input.plan });
  } catch (error) {
    return formatActionError(error, "The story check could not run.");
  }
}

/** Two versions of an episode, watched by someone who is not told which is which. */
export async function comparePlansAction(input: WriteInput & { story: unknown; plan: unknown; other: unknown }) {
  try {
    const request = await readRequest(input, "episode-compare");
    return await comparePlans({ ...request, story: input.story, plan: input.plan, other: input.other });
  } catch (error) {
    return formatActionError(error, "The two versions could not be compared.");
  }
}

/** The writer answers the test. The page keeps whichever version tested better. */
export async function rewritePlanAction(input: WriteInput & { story: unknown; approach: string; plan: unknown; test: unknown }) {
  try {
    const request = await readRequest(input, "episode-rewrite");
    return await rewriteEpisodePlan({
      ...request, story: input.story, approach: approachText(input.approach), plan: input.plan, test: toScriptTest(input.test),
    });
  } catch (error) {
    return formatActionError(error, "The rewrite could not run.");
  }
}

/** Approval 1: save the script and start the cast and place pictures. */
export async function approvePlanAction(input: {
  seriesId: string | null;
  showTitle: string;
  film: boolean;
  anime: boolean;
  script: { name: string; text: string } | null;
  /** Approved together with the script. Null keeps the one the show has. */
  story: unknown;
  plan: unknown;
}) {
  try {
    const userId = await getActiveUserId();
    if (!checkRateLimit(`episode-approve:${userId}`, 6, 60_000).ok) {
      return { error: "Too many requests. Wait a minute and try again." };
    }
    let seriesId = input.seriesId;
    if (seriesId) {
      parseUuid(seriesId, "seriesId");
      await verifySeriesOwnership(seriesId);
    }
    await assertSeriesBuilderReady();
    const [existing, series] = seriesId
      ? await Promise.all([listIngredientsBySeries(seriesId), getSeries(seriesId)])
      : [[], null];
    const known = {
      people: existing.filter((item) => item.kind === "character").map((item) => item.name),
      places: existing.filter((item) => item.kind === "location").map((item) => item.name),
    };
    // Checked before anything is saved.
    const plan = normalizePlan(input.plan, known);
    if (planSeconds(plan) > MAX_EPISODE_SECONDS) {
      return { error: `This episode is ${planSeconds(plan)} seconds. The limit is ${MAX_EPISODE_SECONDS}. Shorten a shot and try again.` };
    }
    const showTitle = String(input.showTitle ?? "").trim().slice(0, 120);
    // The show's look is set by its first episode and reused after that.
    const savedBible = toBible(series?.bible);
    const anime = seriesId ? savedBible.anime === true : input.anime === true;
    const story = toStory(input.story);
    const bible = {
      ...(savedBible.look ? savedBible : plan.bible),
      // The episode's own line is the fallback, so a new show is never without one.
      synopsis: savedBible.synopsis || plan.bible.synopsis || (seriesId ? "" : plan.logline),
      anime,
      ...(story ? { story, outline: storyOutline(story) } : {}),
    };
    const newStory = story !== null && JSON.stringify(story) !== JSON.stringify(savedBible.story ?? null);
    const wardrobe = new Map(
      plan.cast.map((person) => [
        person.name,
        person.wardrobe ||
          splitVoice(existing.find((item) => item.name === person.name)?.description ?? "").wardrobe,
      ]),
    );
    if (!seriesId && !showTitle) return { error: "Give the new show a name." };

    let screenplayId: string | null = null;
    if (!seriesId) {
      // Stored first, so a failed save leaves no half-made show behind.
      const scriptText = String(input.script?.text ?? "").trim().slice(0, MAX_SCREENPLAY_CHARS);
      const scriptPath = scriptText ? await storeScript(userId, scriptText) : null;
      const project = (await listProjects())[0] ?? (await createProject("My shows"));
      const created = await createSeries(project.id, {
        title: showTitle,
        slug: slugifyTitle(showTitle),
      });
      seriesId = created.id;
      await updateSeries(seriesId, {
        default_orientation: input.film ? "landscape" : "portrait",
        bible,
      });
      if (scriptPath) {
        const saved = await createScreenplay({
          seriesId,
          title: String(input.script?.name ?? "").replace(/\.pdf$/i, "").slice(0, 120) || showTitle,
          format: "txt",
          storagePath: scriptPath,
        });
        screenplayId = saved.id;
      }
    } else if ((!savedBible.look && bible.look) || bible.synopsis !== savedBible.synopsis || newStory) {
      await updateSeries(seriesId, { bible });
    }
    for (const person of newOnes(plan.cast, known.people)) {
      await createIngredient({
        seriesId,
        kind: "character",
        name: person.name,
        description: joinVoice(person),
      });
    }
    for (const place of newOnes(plan.places, known.places)) {
      await createIngredient({
        seriesId,
        kind: "location",
        name: place.name,
        description: place.description,
      });
    }
    const episode = await createEpisode(seriesId, plan.title, plan.logline || undefined);
    await createScenesBatch(
      episode.id,
      plan.shots.map((shot) => ({
        title: shot.title,
        actLabel: resolveActLabelForEpisode(episode),
        prompt: finishPrompt(shot, wardrobe, bible.look),
        audioMode: "full",
        generationTier: "standard",
        durationSeconds: shot.seconds,
      })),
    );

    const savedSeriesId = seriesId;
    after(() =>
      makeMissingPictures(savedSeriesId, episode.id).catch((error) =>
        console.error("[episode-plan] pictures failed", error),
      ),
    );
    if (screenplayId) {
      const id = screenplayId;
      // Free: sorts the script into scenes for the show's page.
      after(() =>
        runScreenplayParse({ screenplayId: id, db: createAdminClient() }).catch((error) =>
          console.error("[episode-plan] screenplay parse failed", error),
        ),
      );
    }
    revalidatePath(`/series/${seriesId}`);
    revalidatePath("/");
    return { url: `/series/${seriesId}/episodes/${episode.id}` };
  } catch (error) {
    return formatActionError(error, "The episode could not be saved.");
  }
}
