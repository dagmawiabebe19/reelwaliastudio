import {
  ProviderSubmitError,
  type ProviderJobStatus,
  type StoredReference,
  type TakeJobParams,
  type VideoProvider,
} from "./types";
import { startFrom } from "@/lib/production/blocking";
import { withImageReferences } from "./prompt";

/** https://www.alibabacloud.com/help/en/model-studio/happywan-video-generation-api-reference */
const CREATE_PATH = "/api/v1/services/aigc/video-generation/video-synthesis";
const TASK_PATH = "/api/v1/tasks/";
const MODEL = "happywan";
const MAX_PROMPT_CHARS = 25_000;

export class HappyWanConfigError extends Error {}

export function readHappyWanConfig(env: Record<string, string | undefined> = process.env) {
  const key = env.DASHSCOPE_API_KEY?.trim();
  const host = env.DASHSCOPE_API_HOST?.trim();
  if (!key || !host) {
    throw new HappyWanConfigError(
      "HappyWan is not set up. Add DASHSCOPE_API_KEY and DASHSCOPE_API_HOST.",
    );
  }
  if (key.startsWith("sk-sp-")) {
    throw new HappyWanConfigError(
      "DASHSCOPE_API_KEY is a subscription plan key (sk-sp-). Alibaba doesn't allow those in apps. Create a pay-as-you-go key in Model Studio, Singapore region.",
    );
  }
  if (!/^[a-z0-9.-]+\.aliyuncs\.com$/i.test(host)) {
    throw new HappyWanConfigError(
      "DASHSCOPE_API_HOST must be only the Alibaba hostname, without https:// or a path.",
    );
  }
  return { key, host };
}

type TaskResponse = {
  code?: string;
  message?: string;
  output?: {
    task_id?: string;
    task_status?: string;
    video_url?: string;
    code?: string;
    message?: string;
  };
};

async function readJson(response: Response): Promise<TaskResponse> {
  try {
    return (await response.json()) as TaskResponse;
  } catch {
    return {};
  }
}

export function buildHappyWanRequest(params: TakeJobParams, imageUrls: string[], voiceUrls: string[] = []) {
  const sound =
    params.audioMode === "ambient"
      ? " Sound: ambience and effects only, no spoken dialogue."
      : "";
  const voices = voiceUrls.length
    ? ` ${(params.voices ?? [])
        .map((voice, i) => `Use Audio ${i + 1} only for ${voice.name}'s voice: its tone, pitch and accent, never its words.`)
        .join(" ")}`
    : "";
  // The last frame of the shot before is sent after the cast and place pictures.
  const start = params.follows?.frame ? startFrom(params.references.length + 1) : "";
  const prompt = `${withImageReferences(
    "happywan",
    params.prompt,
    params.references.map((ref) => ref.label),
  )}${start}${sound}${voices} No subtitles or captions.`;

  if (prompt.length > MAX_PROMPT_CHARS) {
    throw new ProviderSubmitError("rejected", "HappyWan: this shot's prompt is too long.");
  }

  return {
    model: MODEL,
    input: {
      prompt,
      media: [
        ...imageUrls.map((url) => ({ type: "reference_image", url })),
        ...voiceUrls.map((url) => ({ type: "reference_audio", url })),
      ],
    },
    parameters: {
      reference_task_type: imageUrls.length || voiceUrls.length ? "reference" : "auto",
      // Always explicit: Alibaba defaults to 1080P, which costs twice as much as 720P.
      resolution: params.resolution.toUpperCase(),
      ratio: params.aspectRatio,
      duration: params.durationSeconds,
      audio: params.audioMode !== "off",
      watermark: false,
    },
  };
}

function submitError(status: number, body: TaskResponse): ProviderSubmitError {
  const code = body.code ?? "";
  const detail = [code, body.message].filter(Boolean).join(": ") || `HTTP ${status}`;
  if (status === 429) return new ProviderSubmitError("throttled", `HappyWan is busy (${detail}).`);
  if (status >= 500 || status === 408) {
    return new ProviderSubmitError("ambiguous", `HappyWan server error (${detail}).`);
  }
  if (status === 401) {
    return new ProviderSubmitError("rejected", `HappyWan rejected the API key or host (${detail}).`);
  }
  if (status === 403 || /access|model.*not.*(found|exist)/i.test(code)) {
    return new ProviderSubmitError(
      "rejected",
      `Alibaba denied access to HappyWan (${detail}). Turn on the "happywan" model for this workspace in Model Studio, Singapore region.`,
    );
  }
  return new ProviderSubmitError("rejected", `HappyWan refused this shot (${detail}).`);
}

export function createHappyWanProvider(deps: {
  signUrl: (ref: Omit<StoredReference, "label">) => Promise<string>;
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
}): VideoProvider {
  const request = deps.fetch ?? fetch;

  return {
    async submit(job) {
      const params = job.params as TakeJobParams;
      let config: ReturnType<typeof readHappyWanConfig>;
      let body: string;
      try {
        config = readHappyWanConfig(deps.env);
        const [images, voices] = await Promise.all([
          Promise.all([...params.references, ...(params.follows?.frame ? [params.follows.frame] : [])].map(deps.signUrl)),
          Promise.all((params.voices ?? []).map(deps.signUrl)),
        ]);
        body = JSON.stringify(buildHappyWanRequest(params, images, voices));
      } catch (error) {
        if (error instanceof ProviderSubmitError) throw error;
        throw new ProviderSubmitError(
          "rejected",
          error instanceof Error ? error.message : "HappyWan: could not prepare this shot.",
        );
      }

      let response: Response;
      try {
        response = await request(`https://${config.host}${CREATE_PATH}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.key}`,
            "Content-Type": "application/json",
            "X-DashScope-Async": "enable",
          },
          body,
          signal: AbortSignal.timeout(60_000),
        });
      } catch {
        throw new ProviderSubmitError("ambiguous", "HappyWan did not answer.");
      }

      const data = await readJson(response);
      if (!response.ok) throw submitError(response.status, data);
      const taskId = data.output?.task_id;
      if (!taskId) {
        throw new ProviderSubmitError("ambiguous", "HappyWan answered without a task ID.");
      }
      return { providerJobId: taskId, endpoint: MODEL };
    },

    async check(_endpoint, taskId): Promise<ProviderJobStatus> {
      const { key, host } = readHappyWanConfig(deps.env);
      const response = await request(`https://${host}${TASK_PATH}${encodeURIComponent(taskId)}`, {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`HappyWan status check failed (HTTP ${response.status}).`);
      const { output } = await readJson(response);
      switch (output?.task_status) {
        case "SUCCEEDED":
          return output.video_url
            ? { state: "succeeded", videoUrl: output.video_url }
            : { state: "failed", error: "HappyWan finished but returned no video." };
        case "FAILED":
        case "CANCELED":
          return {
            state: "failed",
            error: `HappyWan: ${
              [output.code, output.message].filter(Boolean).join(": ") || "generation failed"
            }`,
          };
        case "PENDING":
        case "RUNNING":
          return { state: "running" };
        default:
          return { state: "unknown" };
      }
    },
  };
}

/** Free: looks up a task ID that doesn't exist. Creates nothing. */
export async function testHappyWanConnection(
  deps: { fetch?: typeof fetch; env?: Record<string, string | undefined> } = {},
): Promise<{ ok: boolean; message: string }> {
  try {
    const { key, host } = readHappyWanConfig(deps.env);
    const response = await (deps.fetch ?? fetch)(
      `https://${host}${TASK_PATH}00000000-0000-0000-0000-000000000000`,
      { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) },
    );
    const data = await readJson(response);
    if (response.ok && data.output?.task_status === "UNKNOWN") {
      return {
        ok: true,
        message:
          "Login works. This does not prove your account can generate with HappyWan; only a paid clip can show that.",
      };
    }
    if (response.status === 401) {
      return { ok: false, message: "Login failed. The API key or host is wrong." };
    }
    return { ok: false, message: `Unexpected answer from Alibaba (HTTP ${response.status}).` };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof HappyWanConfigError ? error.message : "Could not reach Alibaba Cloud.",
    };
  }
}
