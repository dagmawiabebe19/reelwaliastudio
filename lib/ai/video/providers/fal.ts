import { ApiError, ValidationError, fal } from "@fal-ai/client";
import { getVideoModel } from "@/lib/ai/video/catalog";
import {
  DEFAULT_SEEDANCE_FAST_MODEL,
  DEFAULT_SEEDANCE_MODEL,
} from "@/lib/ai/video/seedance-constants";
import {
  formatSeedanceLikenessRejection,
  isSeedanceLikenessText,
} from "@/lib/ai/video/seedance-likeness";
import {
  ProviderSubmitError,
  type ExportJobParams,
  type ProviderJobStatus,
  type StoredReference,
  type TakeJobParams,
  type VideoProvider,
} from "./types";
import { withImageReferences } from "./prompt";
import { AMBIENCE_ENDPOINT, MUSIC_ENDPOINT, type SoundJobParams } from "@/lib/film/sound-plan";

export const MERGE_ENDPOINT = "fal-ai/ffmpeg-api/merge-videos";

export function buildFalTakeRequest(
  modelId: string,
  params: TakeJobParams,
  imageUrls: string[],
): { endpoint: string; input: Record<string, unknown> } {
  const model = getVideoModel(modelId);
  if (!model?.falFamily) {
    throw new ProviderSubmitError("rejected", `${modelId} is not a fal video model.`);
  }
  const shared = {
    prompt: withImageReferences("fal", params.prompt, params.references.map((ref) => ref.label)),
    image_urls: imageUrls,
    resolution: params.resolution,
    aspect_ratio: params.aspectRatio,
  };

  if (model.falFamily === "kling-4") {
    return { endpoint: model.endpoint!, input: { ...shared, duration: params.durationSeconds } };
  }
  const seedance = {
    ...shared,
    duration: String(params.durationSeconds),
    generate_audio: params.audioMode !== "off",
  };
  if (model.falFamily === "seedance-2.5") {
    return { endpoint: model.endpoint!, input: { ...seedance, task: "reference" } };
  }
  const endpoint =
    params.resolution === "480p"
      ? process.env.SEEDANCE_FAST_MODEL?.trim() || DEFAULT_SEEDANCE_FAST_MODEL
      : process.env.SEEDANCE_MODEL?.trim() || DEFAULT_SEEDANCE_MODEL;
  return { endpoint, input: seedance };
}

function describe(body: unknown): string {
  const detail = (body as { detail?: unknown } | null)?.detail ?? body;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const text = detail.map((item) => (item as { msg?: string })?.msg).filter(Boolean).join("; ");
    if (text) return text;
  }
  return JSON.stringify(detail ?? "").slice(0, 400);
}

function falKey(): string {
  const key = process.env.FAL_KEY?.trim();
  if (!key) throw new ProviderSubmitError("rejected", "FAL_KEY is not set.");
  return key;
}

/**
 * Plain fetch instead of the fal client: the client retries failed submits,
 * which could create (and bill) the same job twice.
 */
async function submitOnce(
  request: typeof fetch,
  endpoint: string,
  input: Record<string, unknown>,
  webhookUrl: string | null,
) {
  const url = new URL(`https://queue.fal.run/${endpoint}`);
  if (webhookUrl) url.searchParams.set("fal_webhook", webhookUrl);

  const key = falKey();
  let response: Response;
  try {
    response = await request(url, {
      method: "POST",
      headers: { Authorization: `Key ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new ProviderSubmitError("ambiguous", "fal did not answer.");
  }

  const body = (await response.json().catch(() => null)) as { request_id?: string } | null;
  if (!response.ok) {
    const kind =
      response.status === 429
        ? "throttled"
        : response.status >= 500 || response.status === 408
          ? "ambiguous"
          : "rejected";
    throw new ProviderSubmitError(kind, `fal refused the job (${response.status}): ${describe(body)}`);
  }
  if (!body?.request_id) {
    throw new ProviderSubmitError("ambiguous", "fal answered without a request ID.");
  }
  return { providerJobId: body.request_id, endpoint };
}

async function checkFal(endpoint: string, requestId: string): Promise<ProviderJobStatus> {
  fal.config({ credentials: falKey() });
  try {
    const status = (await fal.queue.status(endpoint, { requestId })) as {
      status: string;
      error?: string | null;
    };
    if (status.status !== "COMPLETED") return { state: "running" };
    if (status.error) return { state: "failed", error: status.error };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { state: "unknown" };
    throw error;
  }

  try {
    const { data } = await fal.queue.result(endpoint, { requestId });
    const files = data as { video?: { url?: string }; audio?: { url?: string } } | null;
    const url = files?.video?.url ?? files?.audio?.url;
    return url
      ? { state: "succeeded", videoUrl: url }
      : { state: "failed", error: "fal finished but returned no file." };
  } catch (error) {
    // Only a clear rejection of the job itself counts as failed; anything else is retried.
    if (error instanceof ValidationError || (error instanceof ApiError && [400, 422].includes(error.status))) {
      return { state: "failed", error: describe(error.body) };
    }
    throw error;
  }
}

type FalDeps = {
  uploadImage: (ref: StoredReference) => Promise<string>;
  signUrl: (ref: { bucket: string; storagePath: string }) => Promise<string>;
  webhookUrl: () => string | null;
  fetch?: typeof fetch;
};

async function prepare<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw new ProviderSubmitError(
      "rejected",
      error instanceof Error ? error.message : "Could not prepare the files.",
    );
  }
}

export function createFalProvider(deps: FalDeps): VideoProvider {
  return {
    async submit(job) {
      const params = job.params as TakeJobParams;
      const urls = await prepare(() => Promise.all(params.references.map(deps.uploadImage)));
      const { endpoint, input } = buildFalTakeRequest(job.model, params, urls);
      try {
        return await submitOnce(deps.fetch ?? fetch, endpoint, input, deps.webhookUrl());
      } catch (error) {
        if (error instanceof ProviderSubmitError && isSeedanceLikenessText(error.message)) {
          throw new ProviderSubmitError(
            error.kind,
            formatSeedanceLikenessRejection(params.references.map((ref) => ref.label)),
          );
        }
        throw error;
      }
    },
    check: checkFal,
  };
}

export function createFalMergeProvider(deps: FalDeps): VideoProvider {
  return {
    async submit(job) {
      const params = job.params as ExportJobParams;
      const video_urls = await prepare(() => Promise.all(params.clips.map(deps.signUrl)));
      return submitOnce(
        deps.fetch ?? fetch,
        MERGE_ENDPOINT,
        { video_urls, resolution: { width: params.width, height: params.height } },
        deps.webhookUrl(),
      );
    },
    check: checkFal,
  };
}

export function buildFalSoundRequest(
  params: SoundJobParams,
  filmUrl: string,
): { endpoint: string; input: Record<string, unknown> } {
  return params.role === "music"
    ? {
        endpoint: MUSIC_ENDPOINT,
        input: { video_url: filmUrl, prompt: params.prompt, prompt_influence: 0.7, num_samples: 1 },
      }
    : {
        endpoint: AMBIENCE_ENDPOINT,
        input: { prompt: params.prompt, duration: Math.ceil(params.seconds), audio_format: "mp3" },
      };
}

/** Music that follows the film's own cuts, and steady room sound. */
export function createFalSoundProvider(deps: FalDeps): VideoProvider {
  return {
    async submit(job) {
      const params = job.params as SoundJobParams;
      const filmUrl = params.role === "music" ? await prepare(() => deps.signUrl(params.film)) : "";
      const { endpoint, input } = buildFalSoundRequest(params, filmUrl);
      return submitOnce(deps.fetch ?? fetch, endpoint, input, deps.webhookUrl());
    },
    check: checkFal,
  };
}
