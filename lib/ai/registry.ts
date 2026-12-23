import { readHappyWanConfig } from "@/lib/ai/video/providers/happywan";
import { VIDEO_MODELS, type VideoModelOption } from "@/lib/ai/video/catalog";

export type AspectRatio = "9:16" | "16:9";
export type SafetyTag = "sfw" | "nsfw";
export type ModelKind = "image" | "video" | "voice";

export interface ModelDefinition {
  id: string;
  label: string;
  kind: ModelKind;
  safety: SafetyTag;
  envKey: string;
  /** Extra env vars that must also be set. */
  extraEnvKeys?: readonly string[];
}

/** Ingredient-stage image models + segment video (see lib/ai/video/catalog.ts). */
export const MODEL_REGISTRY: ModelDefinition[] = [
  { id: "openai-image", label: "OpenAI Image", kind: "image", safety: "sfw", envKey: "OPENAI_API_KEY" },
  { id: "seedream", label: "Seedream", kind: "image", safety: "sfw", envKey: "FAL_KEY" },
  { id: "nano-banana", label: "Nano Banana", kind: "image", safety: "sfw", envKey: "FAL_KEY" },
  { id: "grok", label: "Grok Image", kind: "image", safety: "nsfw", envKey: "XAI_API_KEY" },
  ...VIDEO_MODELS.map(({ id, label, envKeys: [envKey, ...extraEnvKeys] }) => ({
    id,
    label,
    kind: "video" as const,
    safety: "sfw" as const,
    envKey,
    extraEnvKeys,
  })),
  { id: "azure-speech", label: "Azure Speech", kind: "voice", safety: "sfw", envKey: "AZURE_SPEECH_KEY" },
];

export function getModelById(id: string): ModelDefinition | undefined {
  return MODEL_REGISTRY.find((model) => model.id === id);
}

export function getModelsByKind(kind: ModelKind): ModelDefinition[] {
  return MODEL_REGISTRY.filter((model) => model.kind === kind);
}

export function isModelConfigured(model: ModelDefinition): boolean {
  return setupProblem(model) === null;
}

function setupProblem(model: ModelDefinition): string | null {
  if (model.id === "happywan") {
    try {
      readHappyWanConfig();
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : "HappyWan is not set up.";
    }
  }
  const missing = [model.envKey, ...(model.extraEnvKeys ?? [])].filter(
    (key) => !process.env[key]?.trim(),
  );
  return missing.length ? `${model.label} is not set up. Add ${missing.join(" and ")}.` : null;
}

export function modelSetupMessage(model: ModelDefinition): string {
  return setupProblem(model) ?? "";
}

export function getConfiguredModels(kind?: ModelKind): ModelDefinition[] {
  const models = kind ? getModelsByKind(kind) : MODEL_REGISTRY;
  return models.filter(isModelConfigured);
}

/** Which video models can be picked right now. Safe to send to the page. */
export function getVideoModelOptions(): VideoModelOption[] {
  return getModelsByKind("video").map((model) => ({
    id: model.id,
    configured: isModelConfigured(model),
  }));
}

/** Client-safe list — only id, label, kind, safety (no env keys). */
export function getPublicModelCatalog(kind?: ModelKind) {
  const models = kind ? getModelsByKind(kind) : MODEL_REGISTRY;
  return models.map((model) => ({
    id: model.id,
    label: model.label,
    kind: model.kind,
    safety: model.safety,
    configured: isModelConfigured(model),
  }));
}
