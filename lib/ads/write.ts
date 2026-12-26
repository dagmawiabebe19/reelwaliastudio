import "server-only";

import {
  adProblems,
  applyAdReview,
  normalizeAdPlan,
  readAdAnswer,
  type AdPlan,
} from "@/lib/ads/plan";
import { AD_SCHEMA, adReviewSystem, adSystem } from "@/lib/ads/prompts";
import type { AdPicture } from "@/lib/ads/picture";
import type { AdLength } from "@/lib/ads/settings";
import { parsePlanJson } from "@/lib/episode-plan/plan";
import { askWriter } from "@/lib/episode-plan/write";

export type AdBrief = {
  brief: string;
  product: string;
  brand: string;
  contact: string;
  seconds: AdLength;
  film: boolean;
  /** The product photo, so the writer describes what is really there. */
  photo: AdPicture | null;
};

const describe = (input: AdBrief) =>
  [
    `Length: ${input.seconds} seconds. Format: ${input.film ? "wide 16:9" : "vertical 9:16 for phones, so frame people and the product close"}.`,
    input.brand ? `Brand: ${input.brand}` : "",
    input.product ? `Product, spelled exactly: ${input.product}` : "",
    input.contact ? `Where to go: ${input.contact}` : "",
    input.photo
      ? "The picture above is the product. Describe it exactly as it looks."
      : "There is no picture of the product. Avoid close-ups of its packaging or label, and never invent what its logo looks like.",
    `The client's brief:\n<brief>\n${input.brief}\n</brief>`,
  ]
    .filter(Boolean)
    .join("\n\n");

const picture = ({ photo }: AdBrief) => photo && { mediaType: photo.mediaType, data: photo.data.toString("base64") };

/** Paid: two different ads for one brief, in one answer so they never repeat each other. */
export async function writeAd(input: AdBrief & { userId: string }): Promise<AdPlan> {
  const { answer } = await askWriter({
    userId: input.userId,
    job: "ad-plan",
    system: adSystem(input.seconds),
    schema: AD_SCHEMA,
    script: "",
    picture: picture(input),
    context: describe(input),
  });
  if (!answer) throw new Error("The writer did not finish. Try again, or use a shorter brief.");
  return readAdAnswer(parsePlanJson(answer), input.seconds);
}

/** Paid: a second read against the brief. It returns only the shots it changed. */
export async function reviewAd(input: AdBrief & { userId: string; plan: unknown }): Promise<{ plan: AdPlan; fixes: string[] }> {
  const plan = normalizeAdPlan(input.plan, input.seconds);
  const versions = plan.versions.map((version) => ({
    title: version.title,
    angle: version.logline,
    hook: version.adaptation.hook,
    close: version.adaptation.cliffhanger,
    cast: version.cast,
    places: version.places,
    shots: version.shots.map((shot, index) => ({ number: index + 1, ...shot })),
  }));
  const problems = adProblems(plan, input.product);
  const { answer } = await askWriter({
    userId: input.userId,
    job: "ad-review",
    system: adReviewSystem(input.seconds),
    schema: AD_SCHEMA,
    script: "",
    picture: picture(input),
    context: [
      describe(input),
      `The end card says: ${[plan.line, plan.contact].filter(Boolean).join(" / ") || "only the brand"}`,
      `The two versions:\n${JSON.stringify(versions)}`,
      `Problems found by the software:\n${problems.map((problem) => `- ${problem}`).join("\n") || "(none)"}`,
    ].join("\n\n"),
  });
  if (!answer) throw new Error("The check did not finish.");
  return applyAdReview(plan, parsePlanJson(answer), input.seconds);
}
