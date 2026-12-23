import type { AspectRatio } from "@/lib/ai/registry";

/** https://docs.modelstudio.console.alibabacloud.com/en/model-studio/qwen-image-generation-and-editing-api-reference */
export function buildQwenImageRequest(input: {
  prompt: string;
  refImageUrls: string[];
  aspectRatio: AspectRatio;
}) {
  // Under 2.25 million pixels, which is the cheaper 1K price.
  const [width, height] = input.aspectRatio === "9:16" ? [1088, 1920] : [1920, 1088];
  return {
    width,
    height,
    body: {
      model: "qwen-image-3.0-pro",
      input: {
        messages: [
          {
            role: "user",
            content: [...input.refImageUrls.slice(0, 3).map((image) => ({ image })), { text: input.prompt }],
          },
        ],
      },
      // Thinking took two to three times longer with no visible gain on angle pictures.
      parameters: { size: `${width}*${height}`, n: 1, watermark: false, enable_thinking: false },
    },
  };
}

type Answer = {
  code?: string;
  message?: string;
  output?: { choices?: { message?: { content?: { image?: string }[] } }[] };
};

export function qwenImageUrl(status: number, answer: Answer): string {
  const url = answer.output?.choices?.[0]?.message?.content?.find((part) => part.image)?.image;
  if (status !== 200 || !url) {
    throw new Error(`Qwen Image (${status}${answer.code ? `, ${answer.code}` : ""}): ${answer.message ?? "no picture came back."}`);
  }
  return url;
}

/** How long to wait before the next call, or null when the line is too long. */
export function createPacer(options: { perMinute: number; maxWaitMs: number; now?: () => number }) {
  const now = options.now ?? Date.now;
  let starts: number[] = [];
  return (): number | null => {
    const at = now();
    starts = starts.filter((start) => start > at - 61_000);
    const blocking = starts[starts.length - options.perMinute];
    const start = blocking === undefined ? at : Math.max(at, blocking + 61_000);
    if (start - at > options.maxWaitMs) return null;
    starts.push(start);
    return start - at;
  };
}
