import "server-only";

import type Anthropic from "@anthropic-ai/sdk";
import { CopilotAbortError, isAbortError, throwIfAborted } from "@/lib/ai/copilot/abort";
import type { CopilotSystemBlocks } from "@/lib/ai/copilot/tools";
import type { TurnBillingState } from "@/lib/ai/copilot/turn-billing";

function buildCachedSystemParam(
  blocks: CopilotSystemBlocks,
): Anthropic.Messages.MessageCreateParams["system"] {
  const parts: Anthropic.Messages.TextBlockParam[] = [
    {
      type: "text",
      text: blocks.stable,
      cache_control: { type: "ephemeral" },
    },
  ];
  if (blocks.volatile.trim()) {
    parts.push({
      type: "text",
      text: blocks.volatile,
    });
  }
  return parts;
}

export async function streamAnthropicTurn(input: {
  client: Anthropic;
  model: string;
  system: CopilotSystemBlocks;
  tools: Anthropic.Tool[];
  messages: Anthropic.MessageParam[];
  abortSignal?: AbortSignal;
  onText: (text: string) => void;
  billing: TurnBillingState;
}): Promise<Anthropic.Message> {
  throwIfAborted(input.abortSignal);

  let partialUsage: Anthropic.Messages.Usage | undefined;

  const stream = input.client.messages.stream(
    {
      model: input.model,
      // The newest models always think first, and thinking counts toward this limit.
      max_tokens: 16_000,
      system: buildCachedSystemParam(input.system),
      tools: input.tools,
      messages: input.messages,
    },
    { signal: input.abortSignal },
  );

  stream.on("text", (text) => {
    input.billing.markAnthropicBillable();
    input.onText(text);
  });

  stream.on("message", (message) => {
    if (message.usage) {
      partialUsage = message.usage;
    }
  });

  try {
    const response = await stream.finalMessage();
    input.billing.markAnthropicBillable(response.usage);
    return response;
  } catch (error) {
    if (isAbortError(error) || input.abortSignal?.aborted) {
      input.billing.markAnthropicBillable(partialUsage);
      throw new CopilotAbortError();
    }
    throw error;
  }
}
