"use client";

import type { ReactNode } from "react";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  generateTakesAction,
  setSceneVideoModelAction,
} from "@/app/(app)/series/[id]/episodes/[episodeId]/generation-actions";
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
  SEEDANCE_AUDIO_MODE_SUMMARY,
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

function shotIntentSummary(intent: ShotIntent): string {
  const label = SHOT_INTENT_LABELS[intent];
  const short = label.split("(")[0]?.trim().toLowerCase() ?? intent.replace(/_/g, " ");
  return short;
}

function FieldLabel({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <div className="mb-1.5">
      <label className="block studio-section-label">{children}</label>
      {hint ? <p className="mt-0.5 text-[10px] text-muted">{hint}</p> : null}
    </div>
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
  const [showAdvanced, setShowAdvanced] = useState(false);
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

  useEffect(() => {
    setModelId(videoModelId);
    setDuration(clampVideoDuration(resolveSceneVideoModel(videoModelId), segmentDurationSeconds));
    setShotIntentOverride(null);
    setAudioModeOverride(null);
    setShowAdvanced(false);
    setTakeCount(1);
    // A model change is handled below and must not reset the other choices.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneId, segmentDurationSeconds]);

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

  function handleGenerate() {
    if (!canGenerate) return;

    startTransition(async () => {
      setStartedMessage(null);
      setInsufficientCredits(null);
      const result = await generateTakesAction({
        sceneId,
        seriesId,
        episodeId,
        quality,
        modelId: model.id,
        durationSeconds: duration,
        takeCount,
        shotIntentOverride: showAdvanced ? shotIntentOverride ?? resolvedShotIntent : undefined,
        audioModeOverride: showAdvanced ? audioModeOverride ?? resolvedAudioMode : undefined,
      });

      if ("error" in result && result.error) {
        if (result.insufficientCredits) {
          setInsufficientCredits(result.insufficientCredits);
        } else {
          alert(result.error);
        }
      } else {
        const takeLabel = takeCount === 1 ? "take" : `${takeCount} takes`;
        setStartedMessage(
          `Generating ${takeLabel} from ${referenceLabels.length} reference${referenceLabels.length === 1 ? "" : "s"}. You can close this page; it will keep going.`,
        );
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

  return (
    <div className="studio-panel-calm space-y-5">
      <div className="space-y-1">
        <span className="studio-segment-panel-badge">This segment</span>
        <h3 className="studio-section-label mt-2">New take</h3>
        <p className="text-[10px] leading-relaxed text-muted">
          Video is made from the bound references and your shot prompt. Shot intent and audio are set
          by the co-pilot.
        </p>
      </div>

      <div className="rounded-md border border-border/60 bg-background/30 px-3 py-2.5">
        <FieldLabel>Video model</FieldLabel>
        <select
          value={model.id}
          onChange={(e) => handleModelChange(e.target.value)}
          aria-label="Video model"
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
        <p className="mt-1.5 text-xs leading-relaxed text-muted">{model.bestFor}</p>
        {model.accessNote ? (
          <p className="mt-1 text-xs leading-relaxed text-amber-200">{model.accessNote}</p>
        ) : null}
        <p className="mt-2 text-xs leading-relaxed text-muted">
          {referenceLabels.length
            ? `References: ${referenceLabels.join(", ")}`
            : "Bind a character sheet or location — mention them in the prompt to auto-bind."}
        </p>
        {referenceLabels.length > model.maxReferenceImages ? (
          <p className="mt-1 text-xs text-amber-200">
            {model.label} uses only the first {model.maxReferenceImages} references.
          </p>
        ) : null}
        <p className="mt-2 text-xs text-muted">
          Shot: {shotIntentSummary(resolvedShotIntent)} · Audio:{" "}
          {SEEDANCE_AUDIO_MODE_SUMMARY[resolvedAudioMode]}
        </p>
      </div>

      <div className="space-y-4 rounded-md border border-border/60 bg-background/30 p-3">
        <div>
          <FieldLabel hint="How many variations to generate this run.">Number of takes</FieldLabel>
          <input
            type="number"
            min={1}
            max={MAX_TAKES}
            value={takeCount}
            onChange={(e) => {
              const next = Number(e.target.value);
              if (!Number.isFinite(next)) return;
              setTakeCount(Math.min(MAX_TAKES, Math.max(1, Math.round(next))));
            }}
            className={selectClass}
          />
        </div>

        <div>
          <FieldLabel hint="Draft is a cheap test; Final is what viewers see.">
            Quality
          </FieldLabel>
          <div className="studio-segmented w-full">
            {(["draft", "final"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setQuality(mode)}
                className={`studio-segmented-item studio-segmented-item--accent capitalize ${
                  quality === mode ? "studio-segmented-item--active" : ""
                }`}
              >
                {mode}
                <span className="mt-0.5 block text-[10px] normal-case text-muted">
                  {resolveVideoResolution(model, mode)}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <FieldLabel hint={`${model.label} makes ${model.minSeconds}–${model.maxSeconds} second clips.`}>Duration</FieldLabel>
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={model.minSeconds}
              max={model.maxSeconds}
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
              aria-label="Duration in seconds"
              className="w-full accent-accent"
            />
            <span className="w-10 shrink-0 text-right text-sm tabular-nums">{duration}s</span>
          </div>
        </div>

        <details
          className="rounded-md border border-border/40 bg-background/20 p-3"
          open={showAdvanced}
          onToggle={(e) => setShowAdvanced((e.target as HTMLDetailsElement).open)}
        >
          <summary className="cursor-pointer text-xs text-muted">Advanced overrides</summary>
          <div className="mt-3 space-y-3">
            <div>
              <FieldLabel>Shot intent</FieldLabel>
              <select
                value={shotIntentOverride ?? resolvedShotIntent}
                onChange={(e) => setShotIntentOverride(e.target.value as ShotIntent)}
                className={selectClass}
              >
                {SHOT_INTENTS.map((intent) => (
                  <option key={intent} value={intent}>
                    {SHOT_INTENT_LABELS[intent]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <FieldLabel>Audio mode</FieldLabel>
              <select
                value={audioModeOverride ?? resolvedAudioMode}
                onChange={(e) => setAudioModeOverride(e.target.value as SeedanceAudioMode)}
                className={selectClass}
              >
                {SEEDANCE_AUDIO_MODE_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </details>
      </div>

      <CreditCostHint
        cost={estimatedCost}
        available={availableCredits}
        isAdmin={userIsAdmin}
        label={
          takeCount > 1
            ? `${takeCount}× ${duration}s ${resolution} shots · about ${formatUsd(estimatedUsd)}`
            : `This ${duration}s ${resolution} shot · about ${formatUsd(estimatedUsd)}`
        }
      />

      {insufficientCredits ? (
        <InsufficientCreditsWall
          needed={insufficientCredits.needed}
          available={insufficientCredits.available}
        />
      ) : null}

      <Button
        type="button"
        onClick={handleGenerate}
        disabled={pending || !canGenerate}
        className="w-full"
      >
        {pending ? "Starting…" : takeCount > 1 ? `Generate ${takeCount} takes` : "Generate video"}
      </Button>

      {startedMessage ? (
        <p className="text-center text-xs text-status-progress">{startedMessage}</p>
      ) : null}

      {!configuredIds.has(model.id) ? (
        <p className="text-center text-xs text-muted">
          {model.label} is not set up. Add {model.envKeys.join(" and ")}, or pick another model.
        </p>
      ) : null}
    </div>
  );
}
