"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { getActiveUserId } from "@/lib/auth/getUser";
import { formatActionError } from "@/lib/credits/action-result";
import { createEpisode } from "@/lib/db/episodes";
import { createIngredient, listIngredientsBySeries, verifySeriesOwnership } from "@/lib/db/ingredients";
import { createProject, listProjects } from "@/lib/db/projects";
import { createScenesBatch } from "@/lib/db/scenes";
import { createSeries, getSeries, slugifyTitle, updateSeries } from "@/lib/db/series";
import { makeMissingPictures } from "@/lib/episode-plan/pictures";
import { finishPrompt, joinVoice, newOnes, normalizePlan, splitVoice } from "@/lib/episode-plan/plan";
import { toBible } from "@/lib/episode-plan/series";
import { MAX_SCRIPT_CHARS, reviewEpisodePlan, writeEpisodePlan } from "@/lib/episode-plan/write";
import { assertSeriesBuilderReady } from "@/lib/film/store";
import { checkRateLimit } from "@/lib/rate-limit";
import { resolveActLabelForEpisode } from "@/lib/storyboard/episode-buckets";
import { parseUuid } from "@/lib/validation/uuid";

export async function writePlanAction(input: {
  seriesId: string | null;
  film: boolean;
  source: string;
}) {
  try {
    const userId = await getActiveUserId();
    const source = String(input.source ?? "").trim();
    if (source.length < 20) return { error: "Write at least a sentence or two about your story." };
    if (source.length > MAX_SCRIPT_CHARS) {
      return { error: "This is too long for one episode. Paste one episode at a time." };
    }
    if (input.seriesId) {
      parseUuid(input.seriesId, "seriesId");
      await verifySeriesOwnership(input.seriesId);
    }
    if (!checkRateLimit(`episode-plan:${userId}`, 5, 60_000).ok) {
      return { error: "Too many requests. Wait a minute and try again." };
    }
    return await writeEpisodePlan({
      userId,
      source,
      seriesId: input.seriesId,
      film: Boolean(input.film),
    });
  } catch (error) {
    return formatActionError(error, "The plan could not be written.");
  }
}

/** The story editor's check. If it fails, the page keeps the plan it already has. */
export async function reviewPlanAction(input: {
  seriesId: string | null;
  film: boolean;
  source: string;
  plan: unknown;
}) {
  try {
    const userId = await getActiveUserId();
    if (input.seriesId) {
      parseUuid(input.seriesId, "seriesId");
      await verifySeriesOwnership(input.seriesId);
    }
    if (!checkRateLimit(`episode-review:${userId}`, 5, 60_000).ok) {
      return { error: "Too many requests. Wait a minute and try again." };
    }
    return await reviewEpisodePlan({
      userId,
      source: String(input.source ?? "").slice(0, MAX_SCRIPT_CHARS),
      seriesId: input.seriesId,
      film: Boolean(input.film),
      plan: input.plan,
    });
  } catch (error) {
    return formatActionError(error, "The story check could not run.");
  }
}

/** Approval 1: save the script and start the cast and place pictures. */
export async function approvePlanAction(input: {
  seriesId: string | null;
  showTitle: string;
  film: boolean;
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
    const showTitle = String(input.showTitle ?? "").trim().slice(0, 120);
    // The show's look is set by its first episode and reused after that.
    const savedBible = toBible(series?.bible);
    const bible = savedBible.look ? savedBible : plan.bible;
    const wardrobe = new Map(
      plan.cast.map((person) => [
        person.name,
        person.wardrobe ||
          splitVoice(existing.find((item) => item.name === person.name)?.description ?? "").wardrobe,
      ]),
    );
    if (!seriesId && !showTitle) return { error: "Give the new show a name." };

    if (!seriesId) {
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
    } else if (!savedBible.look && bible.look) {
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
    revalidatePath(`/series/${seriesId}`);
    revalidatePath("/");
    return { url: `/series/${seriesId}/episodes/${episode.id}` };
  } catch (error) {
    return formatActionError(error, "The episode could not be saved.");
  }
}
