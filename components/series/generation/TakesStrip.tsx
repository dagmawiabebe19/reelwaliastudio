"use client";

import { useMemo, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Download, Star } from "lucide-react";
import {
  starTakeAction,
  clearFailedTakesAction,
  reconcileTakeAction,
} from "@/app/(app)/series/[id]/episodes/[episodeId]/generation-actions";
import {
  deleteTakeAction,
  getTakeDeletePreviewAction,
} from "@/app/(app)/series/[id]/delete-actions";
import { VideoTakePlayer } from "@/components/series/generation/VideoTakePlayer";
import { Button } from "@/components/ui/Button";
import { GeneratingPulse } from "@/components/ui/Skeleton";
import { DeleteConfirmButton } from "@/components/ui/DeleteConfirmButton";
import { ICON_SM, ICON_STROKE } from "@/components/ui/icon";
import { Lightbox, LightboxImageButton, useLightbox } from "@/components/ui/Lightbox";
import { isInFlightGenerationStatus } from "@/lib/generation/in-flight-status";
import type { Orientation } from "@/lib/db/types";
import { getLikenessRejectionDisplay } from "@/lib/ai/video/seedance-likeness";
import { regenerateLikenessSafeReferencesAction } from "@/app/(app)/series/[id]/production-actions";

export type TakeCardData = {
  id: string;
  take_number: number;
  media_type: "image" | "video";
  starred: boolean;
  status: string;
  error_message: string | null;
  assetUrl: string | null;
  model: string | null;
  has_audio?: boolean;
};

interface TakesStripProps {
  sceneId: string;
  seriesId: string;
  episodeId: string;
  sceneTitle: string;
  orientation: Orientation;
  takes: TakeCardData[];
  activeTake: TakeCardData | null;
  /** Null goes back to the newest take. */
  onSelectTake: (takeId: string | null) => void;
}

/** The selected take, with one row underneath to switch, pick or remove takes. */
export function TakesStrip({
  sceneId,
  seriesId,
  episodeId,
  sceneTitle,
  orientation,
  takes,
  activeTake,
  onSelectTake,
}: TakesStripProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const lightbox = useLightbox();
  const failedCount = takes.filter((take) => take.status === "failed").length;

  const imageTakes = useMemo(
    () => takes.filter((take) => take.media_type === "image" && take.assetUrl),
    [takes],
  );
  const imageGallery = useMemo(
    () =>
      imageTakes.map((take) => ({
        src: take.assetUrl!,
        alt: `${sceneTitle} take ${take.take_number}`,
        caption: `Take ${take.take_number}`,
      })),
    [imageTakes, sceneTitle],
  );

  function run(action: () => Promise<{ error?: string } | object | void>, after?: () => void) {
    startTransition(async () => {
      const result = await action();
      if (result && "error" in result && result.error) {
        alert(result.error);
        return;
      }
      after?.();
      router.refresh();
    });
  }

  function handleClearFailed() {
    const confirmed = window.confirm(
      `Remove ${failedCount} failed take${failedCount === 1 ? "" : "s"} from this shot? Other takes are not affected.`,
    );
    if (!confirmed) return;
    run(() => clearFailedTakesAction(sceneId, seriesId, episodeId), () => onSelectTake(null));
  }

  function renderFrame() {
    if (!activeTake) {
      return <p className="px-4 text-center text-sm text-muted">Your video will show here.</p>;
    }
    if (activeTake.assetUrl) {
      return activeTake.media_type === "video" ? (
        <VideoTakePlayer
          key={activeTake.id}
          src={activeTake.assetUrl}
          hasAudio={Boolean(activeTake.has_audio)}
        />
      ) : (
        <LightboxImageButton
          src={activeTake.assetUrl}
          alt={`${sceneTitle} take ${activeTake.take_number}`}
          caption={`Take ${activeTake.take_number}`}
          gallery={imageGallery}
          galleryIndex={Math.max(
            0,
            imageTakes.findIndex((take) => take.id === activeTake.id),
          )}
          onOpenGallery={lightbox.openGallery}
          className="h-full w-full"
          imageClassName="h-full w-full object-contain"
        />
      );
    }
    if (isInFlightGenerationStatus(activeTake.status)) {
      return (
        <div className="flex flex-col items-center gap-3">
          <GeneratingPulse label="Making video…" />
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() => run(() => reconcileTakeAction(activeTake.id, episodeId, seriesId))}
          >
            Check now
          </Button>
        </div>
      );
    }
    if (activeTake.status !== "failed") {
      return <p className="px-4 text-center text-sm text-muted">This take has no video.</p>;
    }

    const likeness = getLikenessRejectionDisplay(activeTake.error_message);
    return (
      <div className="flex max-h-full flex-col items-center gap-3 overflow-y-auto p-4 text-center">
        <p className="text-sm font-medium text-foreground">{likeness.headline}</p>
        <p className="text-xs leading-relaxed text-muted">
          {likeness.detail || activeTake.error_message || "Something went wrong. Try again."}
        </p>
        {likeness.isLikeness ? (
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() =>
                run(() => regenerateLikenessSafeReferencesAction(seriesId, likeness.references))
              }
            >
              Remake the flagged images
            </Button>
            <a
              href={`/series/${seriesId}`}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-muted underline hover:text-foreground"
            >
              Open series images
            </a>
          </>
        ) : null}
      </div>
    );
  }

  const frameShape =
    orientation === "portrait"
      ? "h-full aspect-[9/16] max-w-full"
      : "w-full max-h-full aspect-video";

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <div
          className={`flex items-center justify-center overflow-hidden rounded-lg border border-border bg-background ${frameShape}`}
        >
          {renderFrame()}
        </div>
      </div>

      {activeTake ? (
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-2">
          {takes.length > 1 ? (
            <div className="flex max-w-full items-center gap-1 overflow-x-auto" aria-label="Takes">
              {takes.map((take) => (
                <button
                  key={take.id}
                  type="button"
                  onClick={() => onSelectTake(take.id)}
                  aria-pressed={take.id === activeTake.id}
                  aria-label={`Take ${take.take_number}${take.starred ? ", in the film" : ""}${take.status === "failed" ? ", failed" : ""}`}
                  className={`focus-ring inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-md border px-2 text-xs ${
                    take.id === activeTake.id
                      ? "border-foreground/60 text-foreground"
                      : "border-border text-muted hover:text-foreground"
                  } ${take.status === "failed" ? "line-through" : ""}`}
                >
                  {take.take_number}
                  {take.starred ? (
                    <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden />
                  ) : null}
                </button>
              ))}
            </div>
          ) : null}

          {activeTake.status === "ready" ? (
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              aria-pressed={activeTake.starred}
              onClick={() =>
                run(() => starTakeAction(activeTake.id, !activeTake.starred, seriesId, episodeId))
              }
            >
              <Star
                className={`${ICON_SM} ${activeTake.starred ? "fill-amber-400 text-amber-400" : ""}`}
                strokeWidth={ICON_STROKE}
                aria-hidden
              />
              {activeTake.starred ? "In the film" : "Use in film"}
            </Button>
          ) : null}
          {takes.some((take) => take.starred) ? (
            <a
              href={`/api/export/scene/${sceneId}`}
              className="focus-ring studio-icon-btn"
              aria-label="Download the takes used in the film"
              title="Download the takes used in the film"
            >
              <Download className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
            </a>
          ) : null}
          <DeleteConfirmButton
            key={activeTake.id}
            ariaLabel="Delete this take"
            fetchPreview={() => getTakeDeletePreviewAction(activeTake.id, episodeId, seriesId)}
            onDelete={() => deleteTakeAction(activeTake.id, episodeId, seriesId)}
            onSuccess={() => {
              onSelectTake(null);
              router.refresh();
            }}
          />
          {failedCount > 1 ? (
            <Button type="button" variant="ghost" disabled={pending} onClick={handleClearFailed}>
              Clear {failedCount} failed
            </Button>
          ) : null}
        </div>
      ) : null}
      <Lightbox state={lightbox.state} onClose={lightbox.close} />
    </div>
  );
}
