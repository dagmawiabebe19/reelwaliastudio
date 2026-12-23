"use client";

import type { ReactNode } from "react";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import {
  generateTakesAction,
  setSceneVideoModelAction,
} from "@/app/(app)/series/[id]/episodes/[episodeId]/generation-actions";
import { updateSceneAction } from "@/app/(app)/series/[id]/episodes/[episodeId]/actions";
import { getMyCreditBalanceAction } from "@/app/(app)/credits/balance-action";
import { Button } from "@/components/ui/Button";
import { CreditCostHint } from "@/components/credits/CreditCostHint";
import { InsufficientCreditsWall } from "@/components/credits/InsufficientCreditsWall";
import {
  VIDEO_MODELS,
  clampVideoDuration,
  estimateVideoUsd,
  resolveSceneVideoModel,
  resolveVideoResolution,
  type VideoModelOption,
} from "@/lib/ai/video/catalog";
import { formatUsd } from "@/lib/credits/format";
import { estimateVideoCredits } from "@/lib/credits/pricing";
import {
  SEEDANCE_AUDIO_MODE_OPTIONS,
  type GenerationQualityMode,
  type SeedanceAudioMode,
  normalizeSeedanceAudioMode,
} from "@/lib/ai/video/seedance-constants";
import {
  SHOT_INTENTS,
  SHOT_INTENT_LABELS,
  inferDefaultShotIntent,
  normalizeShotIntent,
  type ShotIntent,
} from "@/lib/production/prompts";
import type { Orientation } from "@/lib/db/types";
import type { ResolvedReference } from "@/lib/production/types";

const MAX_TAKES = 5;

interface GenerationPanelProps {
  sceneId: string;
  seriesId: string;
  episodeId: string;
  videoModels: VideoModelOption[];
  /** Saved on the shot; empty means the studio default. */
  videoModelId?: string | null;
  scenePrompt?: string | null;
  shotIntent?: string | null;
  audioMode?: string | null;
  durationSeconds?: number | null;
  resolvedReferences?: ResolvedReference[];
  /** Saved on the shot; empty means the series default. */
  orientation?: Orientation | null;
  defaultOrientation: Orientation;
  /** Saves unsaved shot text first. Generation stops if this returns false. */
  onBeforeGenerate?: () => Promise<boolean>;
}

function formatReferenceLabel(ref: ResolvedReference): string {
  if (ref.type === "location") return ref.label;
  if (ref.type === "character_sheet") {
    const name = ref.label.split(" · ")[0] ?? ref.label;
    return `${name} sheet`;
  }
  return ref.label.replace(/ \(headshot.*\)/i, "");
}

function boundReferenceLabels(refs: ResolvedReference[]): string[] {
  return refs
    .filter(
      (ref) =>
        (ref.type === "character_sheet" || ref.type === "location" || ref.type === "ingredient") &&
        ref.assetUrls.length > 0,
    )
    .map(formatReferenceLabel);
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="block text-xs text-muted">{label}</span>
      {children}
    </label>
  );
}

const selectClass =
  "studio-select disabled:cursor-not-allowed disabled:opacity-60";

export function GenerationPanel({
  sceneId,
  seriesId,
  episodeId,
  videoModels,
  videoModelId = null,
  scenePrompt = "",
  shotIntent: segmentShotIntent = null,
  audioMode: segmentAudioMode = null,
  durationSeconds: segmentDurationSeconds = null,
  resolvedReferences = [],
  orientation = null,
  defaultOrientation,
  onBeforeGenerate,
}: GenerationPanelProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [takeCount, setTakeCount] = useState(1);
  const [quality, setQuality] = useState<GenerationQualityMode>("final");
  const [modelId, setModelId] = useState(videoModelId);
  const model = resolveSceneVideoModel(modelId);
  const configuredIds = useMemo(
    () => new Set(videoModels.filter((option) => option.configured).map((option) => option.id)),
    [videoModels],
  );
  const [duration, setDuration] = useState(() =>
    clampVideoDuration(resolveSceneVideoModel(videoModelId), segmentDurationSeconds),
  );
  const [shotIntentOverride, setShotIntentOverride] = useState<ShotIntent | null>(null);
  const [audioModeOverride, setAudioModeOverride] = useState<SeedanceAudioMode | null>(null);
  const [startedMessage, setStartedMessage] = useState<string | null>(null);
  const [availableCredits, setAvailableCredits] = useState<number | null>(null);
  const [userIsAdmin, setUserIsAdmin] = useState(false);
  const [insufficientCredits, setInsufficientCredits] = useState<{
    needed: number;
    available: number;
  } | null>(null);

  const resolvedShotIntent = useMemo(
    () =>
      shotIntentOverride ??
      normalizeShotIntent(segmentShotIntent) ??
      inferDefaultShotIntent(scenePrompt ?? ""),
    [shotIntentOverride, segmentShotIntent, scenePrompt],
  );

  const resolvedAudioMode = useMemo(
    () =>
      audioModeOverride ??
      normalizeSeedanceAudioMode(segmentAudioMode) ??
      ("ambient" as SeedanceAudioMode),
    [audioModeOverride, segmentAudioMode],
  );

  const resolution = resolveVideoResolution(model, quality);
  const priced = { modelId: model.id, resolution, durationSeconds: duration };
  const estimatedCost = estimateVideoCredits(priced) * takeCount;
  const estimatedUsd = estimateVideoUsd(priced) * takeCount;

  const referenceLabels = useMemo(
    () => boundReferenceLabels(resolvedReferences),
    [resolvedReferences],
  );
  const canGenerate = configuredIds.has(model.id) && referenceLabels.length > 0;

  // The parent remounts this panel for each shot, so only the saved length can change here.
  useEffect(() => {
    setDuration(clampVideoDuration(resolveSceneVideoModel(modelId), segmentDurationSeconds));
    // A model change clamps the length itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segmentDurationSeconds]);

  useEffect(() => {
    void getMyCreditBalanceAction().then((result) => {
      if (result.balance) {
        setAvailableCredits(result.balance.available);
      }
      if (result.isAdmin) {
        setUserIsAdmin(true);
      }
    });
  }, []);

  function handleModelChange(nextId: string) {
    const previousId = modelId;
    const next = resolveSceneVideoModel(nextId);
    setModelId(next.id);
    setDuration((current) => clampVideoDuration(next, current));
    startTransition(async () => {
      const result = await setSceneVideoModelAction({
        sceneId,
        seriesId,
        episodeId,
        modelId: next.id,
      });
      if ("error" in result && result.error) {
        setModelId(previousId);
        alert(result.error);
      }
    });
  }

  function saveShot(patch: Parameters<typeof updateSceneAction>[3]) {
    startTransition(async () => {
      const result = await updateSceneAction(sceneId, episodeId, seriesId, patch);
      if (result.error) alert(result.error);
      router.refresh();
    });
  }

  function handleGenerate() {
    if (!canGenerate) return;

    startTransition(async () => {
      setStartedMessage(null);
      setInsufficientCredits(null);
      if (onBeforeGenerate && !(await onBeforeGenerate())) return;
      const result = await generateTakesAction({
        sceneId,
        seriesId,
        episodeId,
        quality,
        modelId: model.id,
        durationSeconds: duration,
        takeCount,
        shotIntentOverride: shotIntentOverride ?? undefined,
        audioModeOverride: audioModeOverride ?? undefined,
      });

      if ("error" in result && result.error) {
        if (result.insufficientCredits) {
          setInsufficientCredits(result.insufficientCredits);
        } else {
          alert(result.error);
        }
      } else {
        setStartedMessage("Started. You can close this page.");
        const balance = await getMyCreditBalanceAction();
        if (balance.balance) {
          setAvailableCredits(balance.balance.available);
        }
        if (balance.isAdmin) {
          setUserIsAdmin(true);
        }
        router.refresh();
      }
    });
  }

  const modelReady = configuredIds.has(model.id);

  return (
    <div className="space-y-3">
      <details className="group rounded-md border border-border">
        <summary className="focus-ring flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 rounded-md px-3 text-sm [&::-webkit-details-marker]:hidden">
          <span className="truncate text-foreground-secondary">
            {model.label} · {duration}s · {resolution}
            {takeCount > 1 ? ` · ${takeCount} takes` : ""}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted">
            Change
            <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden />
          </span>
        </summary>
        <div className="grid grid-cols-2 gap-3 border-t border-border p-3">
          <div className="col-span-2">
            <Field label="Video model">
              <select
                value={model.id}
                onChange={(e) => handleModelChange(e.target.value)}
                className={selectClass}
              >
                {VIDEO_MODELS.map((option) => {
                  const ready = configuredIds.has(option.id);
                  const rate = option.usdPerSecond[option.finalResolution] ?? 0;
                  return (
                    <option key={option.id} value={option.id} disabled={!ready}>
                      {option.label} · {formatUsd(rate)}/s{ready ? "" : " (not set up)"}
                    </option>
                  );
                })}
              </select>
            </Field>
          </div>
          <Field label="Length">
            <select
              value={duration}
              onChange={(e) => {
                const next = Number(e.target.value);
                setDuration(next);
                saveShot({ duration_seconds: next });
              }}
              className={selectClass}
            >
              {Array.from({ length: model.maxSeconds - model.minSeconds + 1 }, (_, index) => {
                const seconds = model.minSeconds + index;
                return (
                  <option key={seconds} value={seconds}>
                    {seconds} seconds
                  </option>
                );
              })}
            </select>
          </Field>
          <Field label="Quality">
            <select
              value={quality}
              onChange={(e) => setQuality(e.target.value as GenerationQualityMode)}
              className={selectClass}
            >
              <option value="final">Final ({resolveVideoResolution(model, "final")})</option>
              <option value="draft">Cheap test ({resolveVideoResolution(model, "draft")})</option>
            </select>
          </Field>
          <Field label="Takes">
            <select
              value={takeCount}
              onChange={(e) => setTakeCount(Number(e.target.value))}
              className={selectClass}
            >
              {Array.from({ length: MAX_TAKES }, (_, index) => (
                <option key={index + 1} value={index + 1}>
                  {index + 1}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Shape">
            <select
              value={orientation ?? ""}
              onChange={(e) =>
                saveShot({ orientation: (e.target.value || null) as Orientation | null })
              }
              className={selectClass}
            >
              <option value="">
                Series default ({defaultOrientation === "portrait" ? "9:16" : "16:9"})
              </option>
              <option value="portrait">Vertical 9:16</option>
              <option value="landscape">Wide 16:9</option>
            </select>
          </Field>
          <Field label="Sound">
            <select
              value={resolvedAudioMode}
              onChange={(e) => setAudioModeOverride(e.target.value as SeedanceAudioMode)}
              className={selectClass}
            >
              {SEEDANCE_AUDIO_MODE_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Shot type">
            <select
              value={resolvedShotIntent}
              onChange={(e) => setShotIntentOverride(e.target.value as ShotIntent)}
              className={selectClass}
            >
              {SHOT_INTENTS.map((intent) => (
                <option key={intent} value={intent}>
                  {SHOT_INTENT_LABELS[intent]}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </details>

      {model.accessNote ? <p className="text-xs text-status-progress">{model.accessNote}</p> : null}
      {referenceLabels.length > model.maxReferenceImages ? (
        <p className="text-xs text-status-progress">
          {model.label} uses only the first {model.maxReferenceImages} characters and places.
        </p>
      ) : null}

      {insufficientCredits ? (
        <InsufficientCreditsWall
          needed={insufficientCredits.needed}
          available={insufficientCredits.available}
        />
      ) : null}

      <Button
        type="button"
        variant="secondary"
        onClick={handleGenerate}
        disabled={pending || !canGenerate}
        className="w-full"
      >
        {pending ? "Working…" : `Make only this clip · about ${formatUsd(estimatedUsd)}`}
      </Button>

      <div className="text-center" aria-live="polite">
        {startedMessage ? (
          <p className="text-xs text-status-progress">{startedMessage}</p>
        ) : !modelReady ? (
          <p className="text-xs text-muted">
            {model.label} is not set up. Add {model.envKeys.join(" and ")}, or pick another model.
          </p>
        ) : !referenceLabels.length ? (
          <p className="text-xs text-muted">Add a character or place first.</p>
        ) : (
          <CreditCostHint cost={estimatedCost} available={availableCredits} isAdmin={userIsAdmin} />
        )}
      </div>
    </div>
  );
}
