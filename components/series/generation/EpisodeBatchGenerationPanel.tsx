"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import {
  estimateEpisodeBatchAction,
  generateEpisodeBatchAction,
  type GenerateEpisodeBatchSuccess,
} from "@/app/(app)/series/[id]/episodes/[episodeId]/generation-actions";
import { getMyCreditBalanceAction } from "@/app/(app)/credits/balance-action";
import { Button } from "@/components/ui/Button";
import { CreditCostHint } from "@/components/credits/CreditCostHint";
import { InsufficientCreditsWall } from "@/components/credits/InsufficientCreditsWall";
import { useCloseDetailsOnOutsideClick } from "@/hooks/useCloseDetailsOnOutsideClick";
import { usePollWhilePending } from "@/hooks/usePollWhilePending";
import type { TakeCardData } from "@/components/series/generation/TakesStrip";
import { resolveSceneVideoModel, type VideoModelOption } from "@/lib/ai/video/catalog";
import type { GenerationQualityMode } from "@/lib/ai/video/seedance-constants";
import { formatUsd } from "@/lib/credits/format";
import type { SceneWithBindings } from "@/lib/storyboard/constants";
import { isInFlightGenerationStatus } from "@/lib/generation/in-flight-status";

type SegmentRowStatus = "idle" | "ready" | "remake" | "queued" | "generating" | "done" | "failed" | "skipped";

type QueuedJob = {
  sceneId: string;
  title: string;
  takeId: string;
};

type SkippedSegment = {
  sceneId: string;
  title: string;
  status: string;
  reason: string;
};

interface EpisodeBatchGenerationPanelProps {
  seriesId: string;
  episodeId: string;
  scenes: SceneWithBindings[];
  takesByScene: Record<string, TakeCardData[]>;
  videoModels: VideoModelOption[];
  /** When false, parent owns take status polling. Default true. */
  enableStatusPoll?: boolean;
}

function segmentStatusForTake(take: TakeCardData | undefined): SegmentRowStatus {
  if (!take) return "idle";
  if (isInFlightGenerationStatus(take.status)) return "generating";
  if (take.status === "ready") return "done";
  if (take.status === "failed") return "failed";
  // draft, archived, rejected, cancelled, blocked, null → terminal / idle for polling
  return "idle";
}

const STATUS_LABELS: Record<SegmentRowStatus, string> = {
  idle: "",
  ready: "Will be made",
  remake: "Has video, adds a take",
  queued: "Waiting",
  generating: "Making",
  done: "Done",
  failed: "Failed",
  skipped: "Skipped",
};

export function EpisodeBatchGenerationPanel({
  seriesId,
  episodeId,
  scenes: seriesScenes,
  takesByScene,
  videoModels,
  enableStatusPoll = true,
}: EpisodeBatchGenerationPanelProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // The studio loads every shot in the series; this button is only for this episode.
  const scenes = useMemo(
    () =>
      seriesScenes.filter(
        (scene) => scene.episode_id === episodeId && scene.status !== "archived",
      ),
    [seriesScenes, episodeId],
  );
  const [quality, setQuality] = useState<GenerationQualityMode>("final");
  const [estimate, setEstimate] = useState<{
    totalEstimate: number;
    totalUsd: number;
    readyCount: number;
    segmentCount: number;
    availableCredits: number;
    skipped: SkippedSegment[];
    readySceneIds: string[];
  } | null>(null);
  const [queuedJobs, setQueuedJobs] = useState<QueuedJob[]>([]);
  const [availableCredits, setAvailableCredits] = useState<number | null>(null);
  const [userIsAdmin, setUserIsAdmin] = useState(false);
  const [insufficientCredits, setInsufficientCredits] = useState<{
    needed: number;
    available: number;
  } | null>(null);
  const [batchMessage, setBatchMessage] = useState<string | null>(null);

  const detailsRef = useCloseDetailsOnOutsideClick();

  // Open the details when there is something the button alone cannot explain.
  useEffect(() => {
    if ((insufficientCredits || batchMessage) && detailsRef.current) detailsRef.current.open = true;
  }, [insufficientCredits, batchMessage, detailsRef]);

  const jobByScene = useMemo(
    () => new Map(queuedJobs.map((job) => [job.sceneId, job])),
    [queuedJobs],
  );

  const skippedByScene = useMemo(
    () => new Map((estimate?.skipped ?? []).map((segment) => [segment.sceneId, segment])),
    [estimate?.skipped],
  );

  const segmentRows = useMemo(() => {
    return scenes.map((scene) => {
      const skipped = skippedByScene.get(scene.id);
      const job = jobByScene.get(scene.id);
      const takes = takesByScene[scene.id] ?? [];
      const trackedTake = job ? takes.find((take) => take.id === job.takeId) : undefined;
      const latestTake = takes[takes.length - 1];

      let status: SegmentRowStatus = "idle";
      if (skipped && !job) {
        status = "skipped";
      } else if (job && !trackedTake) {
        status = "queued";
      } else if (job && trackedTake) {
        status = segmentStatusForTake(trackedTake);
      } else if (estimate?.readySceneIds.includes(scene.id)) {
        status = takes.some((take) => take.status === "ready" && take.media_type === "video")
          ? "remake"
          : "ready";
      }

      const displayTake = trackedTake ?? latestTake;
      const errorMessage =
        status === "failed" ? displayTake?.error_message ?? "Generation failed." : null;

      return {
        sceneId: scene.id,
        title: scene.title,
        status,
        errorMessage,
        skippedReason: skipped?.reason ?? null,
      };
    });
  }, [scenes, skippedByScene, jobByScene, takesByScene, estimate?.readySceneIds]);

  const hasPendingBatch = segmentRows.some((row) => row.status === "generating" || row.status === "queued");
  usePollWhilePending(enableStatusPoll && hasPendingBatch);

  const canMakeVideo = videoModels.some((model) => model.configured);
  // Changing a shot's model or length changes the price.
  const priceKey = scenes
    .map((scene) => `${scene.id}:${scene.video_model ?? ""}:${scene.duration_seconds ?? ""}`)
    .join(",");
  const modelLabels = [
    ...new Set(scenes.map((scene) => resolveSceneVideoModel(scene.video_model).label)),
  ].join(", ");

  useEffect(() => {
    if (!canMakeVideo || scenes.length === 0) {
      setEstimate(null);
      return;
    }

    void estimateEpisodeBatchAction({ seriesId, episodeId, quality }).then((result) => {
      if ("error" in result && result.error) return;
      if (!("totalEstimate" in result)) return;
      setEstimate({
        totalEstimate: result.totalEstimate,
        totalUsd: result.totalUsd,
        readyCount: result.ready.length,
        segmentCount: result.segmentCount,
        availableCredits: result.availableCredits,
        skipped: result.skipped,
        readySceneIds: result.ready.map((segment) => segment.sceneId),
      });
      setAvailableCredits(result.availableCredits);
    });
  }, [seriesId, episodeId, quality, canMakeVideo, priceKey, scenes.length]);

  useEffect(() => {
    void getMyCreditBalanceAction().then((result) => {
      if (result.balance) setAvailableCredits(result.balance.available);
      if (result.isAdmin) setUserIsAdmin(true);
    });
  }, []);

  const canGenerate =
    canMakeVideo &&
    Boolean(estimate && estimate.readyCount > 0) &&
    !hasPendingBatch;

  function handleGenerateEpisode() {
    if (!estimate || estimate.readyCount === 0) return;

    const remakeCount = segmentRows.filter((row) => row.status === "remake").length;
    const remakeWarning = remakeCount
      ? `\n\n${remakeCount} already ${remakeCount === 1 ? "has" : "have"} a finished video. You will pay for another take. To avoid that, cancel and generate only the shots you need.`
      : "";
    const confirmed = window.confirm(
      `Make video for ${estimate.readyCount} shot${estimate.readyCount === 1 ? "" : "s"}?\n\nThis costs about ${formatUsd(estimate.totalUsd)} (${estimate.totalEstimate} credits). You have ${availableCredits ?? estimate.availableCredits}.${remakeWarning}`,
    );
    if (!confirmed) return;

    startTransition(async () => {
      setBatchMessage(null);
      setInsufficientCredits(null);

      const result = await generateEpisodeBatchAction({
        seriesId,
        episodeId,
        quality,
        generationApproved: true,
      });

      if ("status" in result && result.status === "pending") {
        const success = result as GenerateEpisodeBatchSuccess;
        const count = success.queuedCount ?? success.jobs.length;
        setQueuedJobs(success.jobs);
        setBatchMessage(`Started ${count} shot${count === 1 ? "" : "s"}. You can close this page.`);
      } else if ("error" in result) {
        if ("insufficientCredits" in result && result.insufficientCredits) {
          setInsufficientCredits(result.insufficientCredits);
        } else if (result.error) {
          alert(result.error);
        }
        return;
      }

      const balance = await getMyCreditBalanceAction();
      if (balance.balance) setAvailableCredits(balance.balance.available);
      if (balance.isAdmin) setUserIsAdmin(true);
      router.refresh();
    });
  }

  if (!canMakeVideo || scenes.length === 0) return null;

  return (
    <div className="flex items-center gap-1">
      <Button type="button" onClick={handleGenerateEpisode} disabled={pending || !canGenerate}>
        {pending
          ? "Starting…"
          : hasPendingBatch
            ? "Making shots…"
            : estimate && estimate.readyCount > 0
              ? `Generate all ${estimate.readyCount} · ${formatUsd(estimate.totalUsd)}`
              : "Generate all"}
      </Button>
      <details ref={detailsRef} className="group relative">
        <summary
          className="focus-ring studio-icon-btn cursor-pointer list-none [&::-webkit-details-marker]:hidden"
          aria-label="Generate all: details"
        >
          <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="absolute right-0 top-full z-30 mt-2 max-h-[60dvh] w-[min(20rem,calc(100vw-2rem))] space-y-3 overflow-y-auto rounded-lg border border-border bg-surface-elevated p-3 shadow-lg">
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="text-muted">Quality</span>
            <select
              value={quality}
              onChange={(e) => setQuality(e.target.value as GenerationQualityMode)}
              className="studio-select !w-auto"
            >
              <option value="final">Final</option>
              <option value="draft">Cheap test</option>
            </select>
          </label>
          {estimate ? (
            <CreditCostHint
              cost={estimate.totalEstimate}
              available={availableCredits}
              isAdmin={userIsAdmin}
              label={`${estimate.readyCount} of ${estimate.segmentCount} shots ready · ${modelLabels}`}
            />
          ) : null}
          {insufficientCredits ? (
            <InsufficientCreditsWall
              needed={insufficientCredits.needed}
              available={insufficientCredits.available}
            />
          ) : null}
          {batchMessage ? <p className="text-xs text-status-progress">{batchMessage}</p> : null}
          <ul className="divide-y divide-border">
            {segmentRows.map((row) => (
              <li key={row.sceneId} className="py-2 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate">{row.title}</span>
                  <span
                    className={`shrink-0 text-xs ${
                      row.status === "done"
                        ? "text-status-released"
                        : row.status === "failed"
                          ? "text-accent"
                          : row.status === "generating" || row.status === "queued"
                            ? "text-status-progress"
                            : "text-muted"
                    }`}
                  >
                    {STATUS_LABELS[row.status]}
                  </span>
                </div>
                {row.skippedReason || row.errorMessage ? (
                  <p className="mt-0.5 text-xs text-muted">{row.errorMessage ?? row.skippedReason}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      </details>
    </div>
  );
}
