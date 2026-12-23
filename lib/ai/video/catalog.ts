/**
 * Every video model the studio can use. Safe for client and server.
 *
 * To add a model hosted on fal: add one entry here with its endpoint, limits and price.
 * To add a new vendor: also add a provider in lib/ai/video/providers.
 */
export type VideoResolution = "480p" | "720p" | "1080p";
export type VideoProviderId = "happywan" | "fal";

export interface VideoModelSpec {
  id: string;
  label: string;
  /** One line that helps someone choose. */
  bestFor: string;
  /** Shown as a warning, e.g. when account access is not guaranteed. */
  accessNote?: string;
  provider: VideoProviderId;
  /** Server env vars that must be set. */
  envKeys: readonly [string, ...string[]];
  /** fal endpoint. Seedance 2.0 is resolved by tier instead. */
  endpoint?: string;
  minSeconds: number;
  maxSeconds: number;
  maxReferenceImages: number;
  draftResolution: VideoResolution;
  finalResolution: VideoResolution;
  /** Provider list price in USD per output second. */
  usdPerSecond: Partial<Record<VideoResolution, number>>;
  /** fal parameter differences between model families. */
  falFamily?: "seedance-2.0" | "seedance-2.5" | "kling-4";
}

export const VIDEO_MODELS: readonly VideoModelSpec[] = [
  {
    id: "happywan",
    label: "HappyWan",
    bestFor: "Default. Lowest cost, long scenes up to 45s, many references.",
    provider: "happywan",
    envKeys: ["DASHSCOPE_API_KEY", "DASHSCOPE_API_HOST"],
    minSeconds: 2,
    maxSeconds: 45,
    maxReferenceImages: 50,
    draftResolution: "480p",
    finalResolution: "720p",
    // https://docs.modelstudio.console.alibabacloud.com/en/model-studio/model-pricing (Singapore)
    usdPerSecond: { "480p": 0.05, "720p": 0.1, "1080p": 0.2 },
  },
  {
    id: "seedance-2.5-flash",
    label: "Seedance 2.5 Flash",
    bestFor: "A second look at a shot, at a mid price.",
    accessNote: "Your fal account may need Seedance 2.5 access.",
    provider: "fal",
    envKeys: ["FAL_KEY"],
    endpoint: "bytedance/seedance-2.5/flash/reference-to-video",
    minSeconds: 4,
    maxSeconds: 30,
    maxReferenceImages: 10,
    draftResolution: "480p",
    finalResolution: "720p",
    // https://fal.ai/models/bytedance/seedance-2.5/flash/reference-to-video/api
    usdPerSecond: { "480p": 0.1345, "720p": 0.3024 },
    falFamily: "seedance-2.5",
  },
  {
    id: "seedance-2.5",
    label: "Seedance 2.5",
    bestFor: "Hero shots. The most expensive option.",
    accessNote: "Your fal account may need Seedance 2.5 access.",
    provider: "fal",
    envKeys: ["FAL_KEY"],
    endpoint: "bytedance/seedance-2.5/reference-to-video",
    minSeconds: 4,
    maxSeconds: 30,
    maxReferenceImages: 30,
    draftResolution: "480p",
    finalResolution: "720p",
    // https://fal.ai/models/bytedance/seedance-2.5/reference-to-video/api
    usdPerSecond: { "480p": 0.2205, "720p": 0.473, "1080p": 1.164 },
    falFamily: "seedance-2.5",
  },
  {
    id: "seedance",
    label: "Seedance 2.0",
    bestFor: "The model this studio used before HappyWan.",
    provider: "fal",
    envKeys: ["FAL_KEY"],
    minSeconds: 4,
    maxSeconds: 12,
    maxReferenceImages: 9,
    draftResolution: "480p",
    finalResolution: "720p",
    // 480p runs on the Fast tier, 720p on Standard.
    usdPerSecond: { "480p": 0.121, "720p": 0.3034 },
    falFamily: "seedance-2.0",
  },
  {
    id: "kling-4",
    label: "Kling 4.0",
    bestFor: "An alternative look for action and camera moves.",
    accessNote: "fal is still opening API access, so it may refuse the job.",
    provider: "fal",
    envKeys: ["FAL_KEY"],
    endpoint: "kling/v4/reference-to-video",
    minSeconds: 3,
    maxSeconds: 30,
    maxReferenceImages: 10,
    draftResolution: "720p",
    finalResolution: "720p",
    // https://fal.ai/models/kling/v4/reference-to-video/api
    usdPerSecond: { "720p": 0.157, "1080p": 0.235 },
    falFamily: "kling-4",
  },
];

export const DEFAULT_VIDEO_MODEL_ID = "happywan";
/** The original model: rows with no video job were made with it. */
export const LEGACY_VIDEO_MODEL_ID = "seedance";

export function getVideoModel(id: string | null | undefined): VideoModelSpec | undefined {
  return VIDEO_MODELS.find((model) => model.id === id);
}

/** Saved choice for a shot, falling back to the studio default. */
export function resolveSceneVideoModel(id: string | null | undefined): VideoModelSpec {
  return getVideoModel(id) ?? getVideoModel(DEFAULT_VIDEO_MODEL_ID)!;
}

export function clampVideoDuration(model: VideoModelSpec, seconds: number | null | undefined): number {
  const value = typeof seconds === "number" && Number.isFinite(seconds) ? Math.round(seconds) : 6;
  return Math.min(model.maxSeconds, Math.max(model.minSeconds, value));
}

export function resolveVideoResolution(
  model: VideoModelSpec,
  quality: "draft" | "final",
): VideoResolution {
  return quality === "draft" ? model.draftResolution : model.finalResolution;
}

export function estimateVideoUsd(input: {
  modelId: string;
  resolution: string;
  durationSeconds: number;
  /** Reference video seconds are billed at the output rate on HappyWan. */
  referenceVideoSeconds?: number;
}): number {
  const model = getVideoModel(input.modelId);
  const rate = model?.usdPerSecond[input.resolution as VideoResolution];
  if (!model || rate === undefined) {
    throw new Error(`No price is set for ${input.modelId} at ${input.resolution}.`);
  }
  const seconds =
    Math.max(1, Math.ceil(input.durationSeconds)) + Math.ceil(input.referenceVideoSeconds ?? 0);
  return rate * seconds;
}

export type VideoModelOption = { id: string; configured: boolean };
