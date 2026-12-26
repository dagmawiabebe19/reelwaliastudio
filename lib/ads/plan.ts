import { usdToCredits } from "@/lib/credits/pricing";
import type { PriceUnit } from "@/lib/credits/price";
import type { AdLength } from "@/lib/ads/settings";
import {
  applyReview,
  MAX_SHOT_SECONDS,
  MIN_SHOT_SECONDS,
  newOnes,
  normalizePlan,
  planCost,
  planSeconds,
  spokenWords,
  type EpisodePlan,
  type PlanShot,
} from "@/lib/episode-plan/plan";

/** Two different ads for one brief. Pure code: used by the server, the page and tests. */
export type AdPlan = {
  title: string;
  /** The words on the end card. */
  line: string;
  contact: string;
  /** What the user should confirm before paying, in plain words. */
  check: string[];
  /** `logline` is the angle. `adaptation.hook` opens the ad and `adaptation.cliffhanger` closes it. */
  versions: [EpisodePlan, EpisodePlan];
};
const NOBODY = { people: [], places: [] };
export const MAX_AD_CAST = 4;
export const MAX_AD_PLACES = 4;
export const MIN_BRIEF_CHARS = 20;

/** Shots share the four story beats of a series, so everything after the script works the same. */
export const AD_BEAT_LABELS: Record<PlanShot["beat"], string> = {
  hook: "Hook",
  rising: "Problem or desire",
  turn: "The product",
  cliffhanger: "Call to action",
};

const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
const record = (value: unknown) => (value && typeof value === "object" ? value : {}) as Record<string, unknown>;

/** The fewest and most shots that can add up to this length. */
export const canFit = (shots: number, seconds: number) =>
  shots * MIN_SHOT_SECONDS <= seconds && shots * MAX_SHOT_SECONDS >= seconds;

/** Filmed seconds always add up to the booked length. Time comes from shots with the least to say. */
export function fitSeconds(shots: PlanShot[], seconds: number): PlanShot[] {
  if (!canFit(shots.length, seconds)) {
    throw new Error(`A ${seconds} second ad can't be made from ${shots.length} shots.`);
  }
  const fitted = shots.map((shot) => ({ ...shot }));
  let left = seconds - planSeconds({ shots: fitted });
  while (left) {
    const step = Math.sign(left);
    const pace = (shot: PlanShot) => spokenWords(shot.prompt) / (shot.seconds + Math.min(0, step));
    const open = fitted.filter((shot) =>
      step > 0 ? shot.seconds < MAX_SHOT_SECONDS : shot.seconds > MIN_SHOT_SECONDS,
    );
    open.sort((a, b) => step * (pace(b) - pace(a)) || step * (a.seconds - b.seconds));
    open[0].seconds += step;
    left -= step;
  }
  return fitted;
}

/** Clean untrusted input: the AI's answer after `readAdAnswer`, or the page's edited copy. */
export function normalizeAdPlan(raw: unknown, seconds: AdLength): AdPlan {
  const input = record(raw);
  const given = Array.isArray(input.versions) ? input.versions : [];
  if (given.length < 2) throw new Error("The writer gave only one version. Try again.");
  const first = normalizePlan(given[0], NOBODY);
  // Version B spells shared people and places exactly like version A, so their pictures are shared too.
  const second = normalizePlan(given[1], NOBODY);
  const versions = [first, second].map((plan) => ({ ...plan, shots: fitSeconds(plan.shots, seconds) })) as AdPlan["versions"];
  if (first.cast.length + newOnes(second.cast, first.cast.map((p) => p.name)).length > MAX_AD_CAST) {
    throw new Error(`Keep it to ${MAX_AD_CAST} people across both versions.`);
  }
  if (first.places.length + newOnes(second.places, first.places.map((p) => p.name)).length > MAX_AD_PLACES) {
    throw new Error(`Keep it to ${MAX_AD_PLACES} places across both versions.`);
  }
  return {
    title: text(input.title, 100) || first.title,
    line: text(input.line, 90),
    contact: text(input.contact, 120),
    check: (Array.isArray(input.check) ? input.check : []).map((item) => text(item, 240)).filter(Boolean).slice(0, 6),
    versions,
  };
}

/** The AI writes people and places once for both versions. */
export function readAdAnswer(raw: unknown, seconds: AdLength): AdPlan {
  const input = record(raw);
  const versions = (Array.isArray(input.versions) ? input.versions : []).map((item) => {
    const version = record(item);
    return {
      title: version.title,
      logline: version.angle,
      cast: input.cast,
      places: input.places,
      shots: version.shots,
      bible: { ...version, synopsis: version.angle, outline: [] },
      adaptation: { hook: version.hook, cliffhanger: version.close, kept: [], changed: [] },
    };
  });
  return normalizeAdPlan({ ...input, versions }, seconds);
}

/** Things code can catch before the checker reads both versions. */
export function adProblems(plan: AdPlan, product: string): string[] {
  return plan.versions.flatMap(({ shots }, index) => {
    const name = index ? "B" : "A";
    const problems = shots.flatMap((shot, i) => [
      ...(spokenWords(shot.prompt) > shot.seconds * 2.5
        ? [`Version ${name}, shot ${i + 1} has too many spoken words for ${shot.seconds} seconds.`]
        : []),
      ...(shot.prompt.length > 1800 ? [`Version ${name}, shot ${i + 1} is too long. Keep it under 1500 characters.`] : []),
    ]);
    if (shots[0].beat !== "hook") problems.push(`Version ${name} does not open on its hook.`);
    if (shots.at(-1)!.beat !== "cliffhanger") problems.push(`Version ${name} does not close on its call to action.`);
    if (product && !shots.some((shot) => shot.prompt.toLowerCase().includes(product.toLowerCase()))) {
      problems.push(`Version ${name} never shows or names ${product}.`);
    }
    return problems;
  });
}

/** Put the checker's rewritten shots into both versions. */
export function applyAdReview(plan: AdPlan, raw: unknown, seconds: AdLength): { plan: AdPlan; fixes: string[] } {
  const answers = record(raw).versions;
  const fixes: string[] = [];
  const versions = plan.versions.map((version, index) => {
    const answer = Array.isArray(answers) ? answers[index] : null;
    const { hook, close } = record(answer);
    const result = applyReview(version, { ...record(answer), adaptation: { hook, cliffhanger: close } }, NOBODY);
    fixes.push(...result.fixes.map((fix) => `Version ${index ? "B" : "A"}: ${fix}`));
    return result.plan;
  });
  return { plan: normalizeAdPlan({ ...plan, versions }, seconds), fixes };
}

/** Real provider dollars for both versions. People and places they share are paid for once. */
export function adCost(plan: AdPlan, price: Parameters<typeof planCost>[2]) {
  const [a, b] = plan.versions;
  const first = planCost(a, NOBODY, price);
  const second = planCost(b, { people: a.cast.map((p) => p.name), places: a.places.map((p) => p.name) }, price);
  return {
    pictures: first.pictures + second.pictures,
    pictureCount: first.pictureCount + second.pictureCount,
    film: first.video + first.finish + second.video + second.finish,
    total: first.total + second.total,
  };
}

/** Shown wherever the paid writing starts. */
export function adWritingPrice(briefChars: number, unit: PriceUnit = "usd"): string {
  const reading = (briefChars / 3 / 1_000_000) * 5 * 1.35;
  const [low, high] = [0.3 + reading, 0.7 + reading];
  const cost =
    unit === "credits"
      ? `about ${usdToCredits(low)} to ${usdToCredits(high)} credits`
      : `about $${low.toFixed(2)} to $${high.toFixed(2)}`;
  return `Writing both versions usually costs ${cost}. You approve them before anything else is made.`;
}
