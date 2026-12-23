import "server-only";

import { errorResult, successResult, type GenerationResult } from "@/lib/ai/shared";
import { formatGenerationError, logGenerationError } from "@/lib/ai/generation/errors";
import type { GenerateImageInput } from "@/lib/ai/image/types";
import { buildQwenImageRequest, createPacer, qwenImageUrl } from "@/lib/ai/image/qwen-request";
import { readHappyWanConfig } from "@/lib/ai/video/providers/happywan";
import { persistGeneratedBuffer } from "@/lib/storage/persist-generated";

const PATH = "/api/v1/services/aigc/multimodal-generation/generation";
const TIMEOUT_MS = 110_000;
/** Alibaba allows 5 a minute. Anyone who would wait too long for this server run uses the other model. */
const pacer = createPacer({ perMinute: 5, maxWaitMs: 125_000 });

/** One picture from up to three references. Uses the HappyWan key. Never retries, so it is paid once. */
export async function runQwenImage(input: GenerateImageInput): Promise<GenerationResult> {
  try {
    const { key, host } = readHappyWanConfig();
    const request = buildQwenImageRequest(input);
    const wait = pacer();
    if (wait === null) return errorResult("Qwen Image is busy.");
    await new Promise((resolve) => setTimeout(resolve, wait));
    input.abortSignal?.throwIfAborted();
    input.onBillableWorkStarted?.();
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const response = await fetch(`https://${host}${PATH}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(request.body),
      signal: input.abortSignal ? AbortSignal.any([input.abortSignal, timeout]) : timeout,
    });
    const url = qwenImageUrl(response.status, await response.json().catch(() => ({})));
    // Alibaba deletes the file after a day, so it is copied right away.
    const file = await fetch(url);
    if (!file.ok) throw new Error(`Qwen Image: the picture could not be downloaded (${file.status}).`);
    const { width, height } = request;
    const stored = await persistGeneratedBuffer({
      sceneId: input.sceneId,
      buffer: Buffer.from(await file.arrayBuffer()),
      contentType: "image/png",
      width,
      height,
      ownerId: input.ownerId,
    });
    return successResult({
      assetUrls: [stored.signedUrl],
      persistedAssets: [
        { bucket: stored.bucket, storagePath: stored.storagePath, mediaType: stored.mediaType, width, height },
      ],
      providerJobId: `qwen-${Date.now()}`,
    });
  } catch (error) {
    logGenerationError("qwen-image", error, { sceneId: input.sceneId, refCount: input.refImageUrls.length });
    return errorResult(formatGenerationError(error, "Qwen Image generation failed."));
  }
}
