"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { normalizeAdPlan, MIN_BRIEF_CHARS } from "@/lib/ads/plan";
import { readPicture, type AdPicture } from "@/lib/ads/picture";
import { toAd, toAdLength, toEndCard, VERSION_NAMES, type AdSettings, type AdVersion } from "@/lib/ads/settings";
import { reviewAd, writeAd, type AdBrief } from "@/lib/ads/write";
import { getActiveUserId } from "@/lib/auth/getUser";
import { formatActionError } from "@/lib/credits/action-result";
import { assertWithinLimits } from "@/lib/credits/limits";
import { assertSufficientCredits } from "@/lib/credits/meter";
import { createAsset } from "@/lib/db/assets";
import { createEpisode } from "@/lib/db/episodes";
import { createIngredient, updateIngredient, verifySeriesOwnership } from "@/lib/db/ingredients";
import { createProject, listProjects } from "@/lib/db/projects";
import { createScenesBatch } from "@/lib/db/scenes";
import { createSeries, deleteSeries, getSeries, slugifyTitle, updateSeries } from "@/lib/db/series";
import { makeMissingPictures } from "@/lib/episode-plan/pictures";
import { finishPrompt, joinVoice, newOnes } from "@/lib/episode-plan/plan";
import { MAX_SOURCE_CHARS } from "@/lib/episode-plan/screenplay";
import { toBible } from "@/lib/episode-plan/series";
import { planEpisodeRun, startEpisodeRun } from "@/lib/episode-runs/start";
import { assertSeriesBuilderReady } from "@/lib/film/store";
import { checkRateLimit } from "@/lib/rate-limit";
import { resolveActLabelForEpisode } from "@/lib/storyboard/episode-buckets";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseUuid } from "@/lib/validation/uuid";
import { runVideoJobs } from "@/lib/video-jobs";

const BUCKET = "assets";
const BUSY = { error: "Too many requests. Wait a minute and try again." };
const line = (value: unknown, max: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export type AdBriefInput = {
  brief: string;
  product: string;
  brand: string;
  contact: string;
  seconds: number;
  film: boolean;
  /** A data URL, made smaller in the browser. */
  photo: string | null;
};

function readBrief(input: AdBriefInput): AdBrief {
  const brief = String(input.brief ?? "").trim();
  if (brief.length < MIN_BRIEF_CHARS) throw new Error("Write at least a sentence or two about the ad.");
  if (brief.length > MAX_SOURCE_CHARS) throw new Error("This brief is too long. Keep the parts about this one ad.");
  return {
    brief,
    product: line(input.product, 80),
    brand: line(input.brand, 60),
    contact: line(input.contact, 120),
    seconds: toAdLength(input.seconds),
    film: Boolean(input.film),
    photo: readPicture(input.photo, "product photo"),
  };
}

export async function writeAdAction(input: AdBriefInput) {
  try {
    const userId = await getActiveUserId();
    const brief = readBrief(input);
    if (!checkRateLimit(`ad-plan:${userId}`, 5, 60_000).ok) return BUSY;
    return { plan: await writeAd({ ...brief, userId }) };
  } catch (error) {
    return formatActionError(error, "The ads could not be written.");
  }
}

/** The check against the brief. If it fails, the page keeps the scripts it already has. */
export async function reviewAdAction(input: AdBriefInput & { plan: unknown }) {
  try {
    const userId = await getActiveUserId();
    const brief = readBrief(input);
    if (!checkRateLimit(`ad-review:${userId}`, 5, 60_000).ok) return BUSY;
    return await reviewAd({ ...brief, userId, plan: input.plan });
  } catch (error) {
    return formatActionError(error, "The check could not run.");
  }
}

async function storePicture(userId: string, seriesId: string, picture: AdPicture): Promise<string> {
  const storagePath = `${userId}/${seriesId}/prop/${crypto.randomUUID()}.${picture.mediaType === "image/png" ? "png" : "jpg"}`;
  const { error } = await createAdminClient()
    .storage.from(BUCKET)
    .upload(storagePath, picture.data, { contentType: picture.mediaType });
  if (error) throw new Error(`The picture could not be saved: ${error.message}`);
  return storagePath;
}

/** Approval 1: save both versions and start the cast and place pictures they share. */
export async function approveAdAction(
  input: AdBriefInput & { plan: unknown; logo: string | null; color: string },
) {
  let created: string | null = null;
  try {
    const userId = await getActiveUserId();
    if (!checkRateLimit(`ad-approve:${userId}`, 6, 60_000).ok) return BUSY;
    await assertSeriesBuilderReady();
    // Checked before anything is saved.
    const brief = readBrief(input);
    const plan = normalizeAdPlan(input.plan, brief.seconds);
    const logo = readPicture(input.logo, "logo");
    const card = toEndCard({ brand: brief.brand || brief.product, line: plan.line, contact: plan.contact, color: input.color });
    if (!card.brand && !logo) return { error: "Add the brand name or a logo for the end card." };

    const [a] = plan.versions;
    const project = (await listProjects())[0] ?? (await createProject("My shows"));
    const { id: seriesId } = await createSeries(project.id, { title: plan.title, slug: slugifyTitle(plan.title) });
    created = seriesId;
    if (logo) card.logo = { bucket: BUCKET, storagePath: await storePicture(userId, seriesId, logo) };
    const ad: AdSettings = { seconds: brief.seconds, product: brief.product, card, versions: [], picked: null };
    // Marked as an ad first, so it never shows up as a series.
    const bible = { ...a.bible, ad };
    await updateSeries(seriesId, {
      default_orientation: brief.film ? "landscape" : "portrait",
      bible,
      brief_markdown: `This is a ${brief.seconds} second commercial in two versions, not a drama. Never add facts, prices or claims that are not in this brief.\n\n${brief.brief}`,
    });

    const people = [...a.cast, ...newOnes(plan.versions[1].cast, a.cast.map((person) => person.name))];
    const places = [...a.places, ...newOnes(plan.versions[1].places, a.places.map((place) => place.name))];
    for (const person of people) {
      await createIngredient({ seriesId, kind: "character", name: person.name, description: joinVoice(person) });
    }
    for (const place of places) {
      await createIngredient({ seriesId, kind: "location", name: place.name, description: place.description });
    }
    if (brief.photo && brief.product) {
      const storagePath = await storePicture(userId, seriesId, brief.photo);
      const asset = await createAsset({ bucket: BUCKET, storagePath, mediaType: "image", source: "uploaded" });
      const product = await createIngredient({ seriesId, kind: "prop", name: brief.product, primaryAssetId: asset.id });
      await updateIngredient(product.id, { metadata: { product: true } });
    }

    const versions: AdVersion[] = [];
    for (const [index, version] of plan.versions.entries()) {
      const wardrobe = new Map(version.cast.map((person) => [person.name, person.wardrobe]));
      const episode = await createEpisode(
        seriesId,
        `Version ${VERSION_NAMES[index]}: ${version.title}`,
        version.logline || undefined,
      );
      await createScenesBatch(
        episode.id,
        version.shots.map((shot) => ({
          title: shot.title,
          actLabel: resolveActLabelForEpisode(episode),
          prompt: finishPrompt(shot, wardrobe, version.bible.look),
          audioMode: "full",
          generationTier: "standard",
          durationSeconds: shot.seconds,
        })),
      );
      const { music, sound, grade } = version.bible;
      versions.push({ episodeId: episode.id, angle: version.logline, music, sound, grade });
    }
    await updateSeries(seriesId, { bible: toBible({ ...bible, ad: { ...ad, versions } }) });
    created = null;

    after(() => makePictures(seriesId, versions));
    revalidatePath("/ads");
    revalidatePath("/");
    return { url: `/ads/${seriesId}` };
  } catch (error) {
    // Nothing was made yet, so a half-saved ad is removed.
    if (created) await deleteSeries(created).catch(() => undefined);
    return formatActionError(error, "The ad could not be saved.");
  }
}

/** One version after the other, so a person or place they share is only paid for once. */
async function makePictures(seriesId: string, versions: AdVersion[]) {
  for (const version of versions) {
    await makeMissingPictures(seriesId, version.episodeId).catch((error) =>
      console.error("[ads] pictures failed", error),
    );
  }
}

async function open(adId: string, action: string) {
  const userId = await getActiveUserId();
  parseUuid(adId, "adId");
  await verifySeriesOwnership(adId);
  const series = await getSeries(adId);
  const bible = toBible(series?.bible);
  const ad = toAd(bible.ad);
  if (!series || !ad) throw new Error("Ad not found.");
  if (!checkRateLimit(`${action}:${userId}`, 6, 60_000).ok) throw new Error(BUSY.error);
  return { userId, bible, ad };
}

export async function makeAdPicturesAction(adId: string) {
  try {
    const { ad } = await open(adId, "ad-pictures");
    after(() => makePictures(adId, ad.versions));
    return { success: true as const };
  } catch (error) {
    return formatActionError(error, "The pictures could not be started.");
  }
}

/** Approval 2: make every version sent, at the prices shown. Both fit the limits, or neither starts. */
export async function makeAdAction(input: {
  adId: string;
  versions: Array<{ episodeId: string; approved: number; approvedRemake: number }>;
}) {
  try {
    const { userId, ad } = await open(input.adId, "make-ad");
    const wanted = Array.isArray(input.versions) ? input.versions : [];
    const allowed = wanted.every(
      (item) =>
        ad.versions.some((version) => version.episodeId === item.episodeId) &&
        [item.approved, item.approvedRemake].every((price) => Number.isFinite(price) && price >= 0),
    );
    const ids = new Set(wanted.map((item) => item.episodeId));
    if (!wanted.length || !allowed || ids.size !== wanted.length) return { error: "Check the price and try again." };

    if (wanted.length > 1) {
      const plans = await Promise.all(wanted.map((item) => planEpisodeRun(input.adId, item.episodeId)));
      const problem = plans.flatMap((plan) => plan.problems)[0];
      if (problem) return { error: `Some shots aren't ready. ${problem.title}: ${problem.reason}` };
      await assertWithinLimits({ userId, addUsd: plans.reduce((sum, plan) => sum + plan.totalUsd, 0) });
      await assertSufficientCredits(userId, plans.reduce((sum, plan) => sum + plan.totalCredits, 0));
    }
    let started = 0;
    try {
      for (const { episodeId, approved, approvedRemake } of wanted) {
        await startEpisodeRun({ seriesId: input.adId, episodeId, userId, approved, approvedRemake });
        started += 1;
      }
    } finally {
      if (started) after(() => runVideoJobs({ budgetMs: 150_000 }));
    }
    revalidatePath(`/ads/${input.adId}`);
    return { success: true as const };
  } catch (error) {
    return formatActionError(error, "The ad could not be started.");
  }
}

export async function pickAdVersionAction(adId: string, episodeId: string) {
  try {
    const { bible, ad } = await open(adId, "pick-ad");
    if (!ad.versions.some((version) => version.episodeId === episodeId)) return { error: "Version not found." };
    // Pressing the chosen one again clears the choice.
    const picked = ad.picked === episodeId ? null : episodeId;
    await updateSeries(adId, { bible: toBible({ ...bible, ad: { ...ad, picked } }) });
    revalidatePath(`/ads/${adId}`);
    revalidatePath("/ads");
    return { success: true as const };
  } catch (error) {
    return formatActionError(error, "Your choice could not be saved.");
  }
}
