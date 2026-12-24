"use client";

import { memo, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Clapperboard, Plus } from "lucide-react";
import {
  createSceneAction,
  reorderScenesAction,
} from "@/app/(app)/series/[id]/episodes/[episodeId]/actions";
import { Button } from "@/components/ui/Button";
import type { TakeCardData } from "@/components/series/generation/TakesStrip";
import type { Episode, Orientation } from "@/lib/db/types";
import {
  resolveRepresentativeTake,
  sceneHasPendingVideoTake,
} from "@/lib/storyboard/studio-visuals";
import type { SceneWithBindings } from "@/lib/storyboard/constants";
import {
  ARCHIVE_BUCKET_ID,
  STORYBOARD_ONLY_BUCKET_ID,
  STORYBOARD_ONLY_LABEL,
  buildEpisodeBuckets,
  clearHighlightSegments,
  computeEpisodeOrderAfterBucketReorder,
  episodeBucketLabel,
  readHighlightSegments,
  scenesForBucket,
  type SegmentBucket,
} from "@/lib/storyboard/episode-buckets";
import { effectiveOrientation } from "@/lib/storyboard/orientation";
import { noteStudioRender } from "@/lib/debug/studio-render-count";
import { ICON_SM, ICON_STROKE } from "@/components/ui/icon";
import { episodeName } from "@/lib/export/names";

const STRIP_END_DROP_ID = "__strip_end__";
const SCENE_DRAG_MIME = "application/x-reelwalia-scene-id";

interface SceneRailProps {
  seriesId: string;
  episodeId: string;
  episodes: Episode[];
  defaultOrientation: Orientation;
  scenes: SceneWithBindings[];
  selectedSceneId: string | null;
  onSelectScene: (sceneId: string) => void;
  takesByScene?: Record<string, TakeCardData[]>;
}

function ShotCard({
  scene,
  sceneNumber,
  orientation,
  takes,
  isSelected,
  isHighlighted,
  isDragging,
  isDropTarget,
  draggable,
  onSelect,
  onDragStart,
  onDragEnd,
  onCardDragOver,
  onCardDrop,
  cardRef,
}: {
  scene: SceneWithBindings;
  sceneNumber: number;
  orientation: Orientation;
  takes: TakeCardData[];
  isSelected: boolean;
  isHighlighted: boolean;
  isDragging: boolean;
  isDropTarget: boolean;
  draggable: boolean;
  onSelect: () => void;
  onDragStart: (sceneId: string, event: React.DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onCardDragOver: (sceneId: string, event: React.DragEvent<HTMLElement>) => void;
  onCardDrop: (sceneId: string, event: React.DragEvent<HTMLElement>) => void;
  cardRef?: (node: HTMLElement | null) => void;
}) {
  const representative = resolveRepresentativeTake(takes);
  const isGenerating = sceneHasPendingVideoTake(takes);
  const lastTake = takes[takes.length - 1];
  const status = isGenerating
    ? { label: "Making…", className: "text-status-progress" }
    : representative
      ? { label: "Ready", className: "text-status-released" }
      : lastTake?.status === "failed"
        ? { label: "Failed", className: "text-accent" }
        : { label: "Not made", className: "text-muted" };

  return (
    <article
      ref={cardRef}
      role="button"
      tabIndex={0}
      aria-pressed={isSelected}
      aria-label={`Shot ${sceneNumber}: ${scene.title}`}
      title={draggable ? `${scene.title} (drag to reorder)` : scene.title}
      draggable={draggable}
      onDragStart={(event) => onDragStart(scene.id, event)}
      onDragEnd={onDragEnd}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
      onDragOver={(event) => onCardDragOver(scene.id, event)}
      onDrop={(event) => onCardDrop(scene.id, event)}
      className={`studio-segment-card focus-ring flex w-44 items-center gap-2.5 p-1.5 ${
        isSelected ? "studio-segment-card--active" : ""
      } ${isHighlighted ? "studio-segment-card--new" : ""} ${
        isDragging ? "studio-segment-card--dragging" : ""
      } ${isDropTarget ? "studio-segment-card--drop-target" : ""}`}
    >
      <div
        className={`flex h-12 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-background ${
          orientation === "portrait" ? "w-[1.6875rem]" : "w-16"
        }`}
      >
        {!representative?.assetUrl ? (
          <Clapperboard className={`${ICON_SM} text-muted/50`} strokeWidth={ICON_STROKE} aria-hidden />
        ) : representative.media_type === "video" ? (
          <video
            src={representative.assetUrl}
            muted
            playsInline
            preload="metadata"
            className="pointer-events-none h-full w-full object-cover"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={representative.assetUrl}
            alt=""
            draggable={false}
            className="h-full w-full object-cover"
          />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium text-foreground">
          {sceneNumber}. {scene.title}
        </p>
        <p className={`mt-0.5 truncate text-xs ${status.className}`}>{status.label}</p>
      </div>
    </article>
  );
}

export const SceneRail = memo(function SceneRail({
  seriesId,
  episodeId,
  episodes,
  defaultOrientation,
  scenes,
  selectedSceneId,
  onSelectScene,
  takesByScene = {},
}: SceneRailProps) {
  noteStudioRender("SceneRail");
  const router = useRouter();
  const scrollRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const [showArchive, setShowArchive] = useState(false);
  const [pending, startTransition] = useTransition();
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropBeforeId, setDropBeforeId] = useState<string | null>(null);
  const [activeBucketId, setActiveBucketId] = useState<string>(episodeId);
  const [highlightSceneIds, setHighlightSceneIds] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);

  const episodeBuckets = useMemo(() => buildEpisodeBuckets(episodes), [episodes]);
  // Depend on sceneIdsKey (primitive), NOT `scenes` array identity — every
  // router.refresh() after draft_storyboard creates a new scenes array and would
  // re-enter the highlight effect, cancel the clear timer, and storm the main thread.
  const sceneIdsKey = useMemo(() => scenes.map((s) => s.id).join(","), [scenes]);
  const scenesRef = useRef(scenes);
  scenesRef.current = scenes;
  // Apply co-pilot "new segments" highlight once; clear storage after apply so
  // remounts from coalesced router.refresh cannot re-enter and cancel the timer.
  useEffect(() => {
    const payload = readHighlightSegments();
    if (!payload?.sceneIds.length) return;

    const currentScenes = scenesRef.current;
    const overlap = payload.sceneIds.some((id) =>
      currentScenes.some((scene) => scene.id === id),
    );
    // Keep payload until the new segment rows have arrived via router.refresh.
    if (!overlap) return;

    clearHighlightSegments();

    const targetEpisodeId = payload.episodeId ?? episodeId;
    const firstScene = currentScenes.find((scene) => payload.sceneIds.includes(scene.id));

    if (firstScene) {
      if (firstScene.status === "archived") {
        setShowArchive(true);
      } else if (
        (firstScene.act_label ?? STORYBOARD_ONLY_LABEL) === STORYBOARD_ONLY_LABEL
      ) {
        setShowArchive(false);
        setActiveBucketId(STORYBOARD_ONLY_BUCKET_ID);
      } else {
        setShowArchive(false);
        setActiveBucketId(firstScene.episode_id);
      }
    } else {
      setShowArchive(false);
      setActiveBucketId(targetEpisodeId);
    }

    setHighlightSceneIds(payload.sceneIds);
    const selectId = payload.sceneIds[payload.sceneIds.length - 1];
    if (selectId) onSelectScene(selectId);

    const lastSceneId = payload.sceneIds[payload.sceneIds.length - 1];
    window.setTimeout(() => {
      if (lastSceneId) scrollToScene(lastSceneId);
      else scrollToEnd();
    }, 80);

    const clearTimer = window.setTimeout(() => {
      setHighlightSceneIds([]);
    }, 2800);

    return () => window.clearTimeout(clearTimer);
  }, [episodeId, onSelectScene, sceneIdsKey]);

  const storyboardBucket: SegmentBucket = {
    id: STORYBOARD_ONLY_BUCKET_ID,
    type: "storyboard-only",
    label: STORYBOARD_ONLY_LABEL,
  };
  const archiveBucket: SegmentBucket = {
    id: ARCHIVE_BUCKET_ID,
    type: "archive",
    label: "Archive",
  };

  useEffect(() => {
    if (!showArchive) {
      setActiveBucketId(episodeId);
    }
  }, [episodeId, showArchive]);

  const archivedScenes = scenes.filter((scene) => scene.status === "archived");

  const currentBucket: SegmentBucket = showArchive
    ? archiveBucket
    : activeBucketId === STORYBOARD_ONLY_BUCKET_ID
      ? storyboardBucket
      : episodeBuckets.find((bucket) => bucket.id === activeBucketId) ?? {
          id: episodeId,
          type: "episode",
          episodeId,
          label:
            episodeBucketLabel(
              episodes.find((episode) => episode.id === episodeId)?.sort_order ?? 0,
            ),
        };

  const bucketScenes = scenesForBucket(scenes, currentBucket);

  const autoScrollStrip = (clientX: number) => {
    const container = scrollRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const edge = 56;
    let delta = 0;
    if (clientX < rect.left + edge) {
      delta = -Math.ceil((rect.left + edge - clientX) / 6);
    } else if (clientX > rect.right - edge) {
      delta = Math.ceil((clientX - (rect.right - edge)) / 6);
    }

    if (delta !== 0) {
      container.scrollLeft += delta;
    }
  };

  function scrollToScene(sceneId: string) {
    const node = cardRefs.current.get(sceneId);
    const container = scrollRef.current;
    if (!node || !container) return;
    const nodeLeft = node.offsetLeft;
    const nodeRight = nodeLeft + node.offsetWidth;
    const viewLeft = container.scrollLeft;
    const viewRight = viewLeft + container.clientWidth;
    if (nodeLeft < viewLeft || nodeRight > viewRight) {
      container.scrollTo({
        left: Math.max(0, nodeLeft - container.clientWidth / 2 + node.offsetWidth / 2),
        behavior: "smooth",
      });
    }
  }

  function scrollToEnd() {
    const container = scrollRef.current;
    if (!container) return;
    container.scrollTo({ left: container.scrollWidth, behavior: "smooth" });
  }

  useEffect(() => {
    if (!highlightSceneIds.length) return;
    const lastSceneId = highlightSceneIds[highlightSceneIds.length - 1];
    window.setTimeout(() => scrollToScene(lastSceneId), 50);
  }, [activeBucketId, showArchive, highlightSceneIds, bucketScenes.length]);

  function handleCreate(formData: FormData) {
    // Only an episode view adds to an episode; other views keep the shot unassigned.
    formData.set(
      "actLabel",
      currentBucket.type === "episode" ? currentBucket.label : STORYBOARD_ONLY_LABEL,
    );

    startTransition(async () => {
      const targetEpisodeId =
        currentBucket.type === "episode" ? currentBucket.episodeId : episodeId;

      const result = await createSceneAction(targetEpisodeId, seriesId, formData);
      if (result.error) {
        alert(result.error);
        return;
      }
      setAdding(false);
      router.refresh();
    });
  }

  function clearDragState() {
    setDragId(null);
    setDropBeforeId(null);
  }

  function readDraggedSceneId(event: React.DragEvent): string | null {
    const fromMime = event.dataTransfer.getData(SCENE_DRAG_MIME);
    if (fromMime) return fromMime;
    const plain = event.dataTransfer.getData("text/plain");
    return plain || dragId;
  }

  function persistBucketOrder(orderedBucketIds: string[]) {
    const targetEpisodeId =
      currentBucket.type === "episode" ? currentBucket.episodeId : episodeId;
    const episodeOrder = computeEpisodeOrderAfterBucketReorder(
      scenes,
      currentBucket,
      orderedBucketIds,
      episodeId,
    );

    startTransition(async () => {
      const result = await reorderScenesAction(targetEpisodeId, seriesId, episodeOrder);
      if (result.error) alert(result.error);
      router.refresh();
    });
  }

  function reorderWithinBucket(draggedId: string, insertBeforeId: string) {
    const ids = bucketScenes.map((scene) => scene.id);
    const fromIndex = ids.indexOf(draggedId);
    if (fromIndex < 0) return;

    ids.splice(fromIndex, 1);
    if (insertBeforeId === STRIP_END_DROP_ID) {
      ids.push(draggedId);
    } else {
      const toIndex = ids.indexOf(insertBeforeId);
      if (toIndex < 0) ids.push(draggedId);
      else ids.splice(toIndex, 0, draggedId);
    }

    persistBucketOrder(ids);
  }

  function handleDragStart(sceneId: string, event: React.DragEvent<HTMLElement>) {
    event.dataTransfer.setData(SCENE_DRAG_MIME, sceneId);
    event.dataTransfer.setData("text/plain", sceneId);
    event.dataTransfer.effectAllowed = "move";
    setDragId(sceneId);
  }

  function handleStripDragOver(event: React.DragEvent<HTMLDivElement>) {
    if (!dragId || showArchive) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    autoScrollStrip(event.clientX);
  }

  function handleCardDragOver(sceneId: string, event: React.DragEvent<HTMLElement>) {
    if (!dragId || showArchive || dragId === sceneId) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    autoScrollStrip(event.clientX);

    const target = event.currentTarget.getBoundingClientRect();
    if (event.clientX < target.left + target.width / 2) {
      setDropBeforeId(sceneId);
    } else {
      const index = bucketScenes.findIndex((scene) => scene.id === sceneId);
      const nextScene = index >= 0 ? bucketScenes[index + 1] : null;
      setDropBeforeId(nextScene?.id ?? STRIP_END_DROP_ID);
    }
  }

  function handleCardDrop(sceneId: string, event: React.DragEvent<HTMLElement>) {
    if (showArchive) return;
    event.preventDefault();
    event.stopPropagation();

    const draggedId = readDraggedSceneId(event);
    if (!draggedId || draggedId === sceneId) {
      clearDragState();
      return;
    }

    const target = event.currentTarget.getBoundingClientRect();
    const insertBeforeId =
      event.clientX < target.left + target.width / 2
        ? sceneId
        : bucketScenes[bucketScenes.findIndex((s) => s.id === sceneId) + 1]?.id ??
          STRIP_END_DROP_ID;

    reorderWithinBucket(draggedId, insertBeforeId);
    clearDragState();
  }

  function handleStripDrop(event: React.DragEvent<HTMLDivElement>) {
    if (!dragId || showArchive) return;
    event.preventDefault();
    const draggedId = readDraggedSceneId(event);
    if (!draggedId) {
      clearDragState();
      return;
    }
    if (dropBeforeId === STRIP_END_DROP_ID) {
      reorderWithinBucket(draggedId, STRIP_END_DROP_ID);
    }
    clearDragState();
  }

  const unassignedCount = scenesForBucket(scenes, storyboardBucket).length;
  const currentEpisode = episodes.find((episode) => episode.id === episodeId);
  const otherEpisodes = episodes.filter((episode) => episode.id !== episodeId);

  return (
    <div className="space-y-2">
      <select
        aria-label="Which shots to show"
        value={showArchive ? ARCHIVE_BUCKET_ID : activeBucketId}
        onChange={(event) => {
          const next = event.target.value;
          setAdding(false);
          setShowArchive(next === ARCHIVE_BUCKET_ID);
          setActiveBucketId(next === ARCHIVE_BUCKET_ID ? episodeId : next);
        }}
        className="studio-select !min-h-8 !w-auto max-w-[45%] truncate !border-transparent !bg-transparent !py-1 !pl-0 !text-sm font-medium"
      >
        <option value={currentEpisode?.id ?? episodeId}>Shots in this episode</option>
        <option value={STORYBOARD_ONLY_BUCKET_ID}>Unassigned shots ({unassignedCount})</option>
        <option value={ARCHIVE_BUCKET_ID}>Archived shots ({archivedScenes.length})</option>
        {otherEpisodes.length ? (
          <optgroup label="Other episodes">
            {otherEpisodes.map((episode) => (
              <option key={episode.id} value={episode.id}>
                {episodeName(episode)}
              </option>
            ))}
          </optgroup>
        ) : null}
      </select>

      <div
        ref={scrollRef}
        className={`studio-timeline-scroll items-center ${dragId ? "studio-timeline-scroll--dragging" : ""}`}
        onDragOver={handleStripDragOver}
        onDrop={handleStripDrop}
      >
        {bucketScenes.map((scene, index) => (
          <ShotCard
            key={scene.id}
            scene={scene}
            sceneNumber={index + 1}
            orientation={effectiveOrientation(scene.orientation, defaultOrientation)}
            takes={takesByScene[scene.id] ?? []}
            isSelected={selectedSceneId === scene.id}
            isHighlighted={highlightSceneIds.includes(scene.id)}
            isDragging={dragId === scene.id}
            isDropTarget={dropBeforeId === scene.id}
            draggable={!showArchive}
            onSelect={() => onSelectScene(scene.id)}
            onDragStart={handleDragStart}
            onDragEnd={clearDragState}
            onCardDragOver={handleCardDragOver}
            onCardDrop={handleCardDrop}
            cardRef={(node) => {
              if (node) cardRefs.current.set(scene.id, node);
              else cardRefs.current.delete(scene.id);
            }}
          />
        ))}

        {showArchive ? (
          bucketScenes.length === 0 ? (
            <p className="py-4 text-sm text-muted">No archived shots.</p>
          ) : null
        ) : adding ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              handleCreate(new FormData(event.currentTarget));
            }}
            className="flex shrink-0 items-center gap-2"
          >
            <input
              name="title"
              required
              autoFocus
              placeholder="Shot name"
              aria-label="Shot name"
              onKeyDown={(event) => {
                if (event.key === "Escape") setAdding(false);
              }}
              className="studio-input !w-44"
            />
            <Button type="submit" disabled={pending}>
              {pending ? "Adding…" : "Add"}
            </Button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="focus-ring flex h-[3.875rem] shrink-0 items-center gap-1.5 rounded-md border border-dashed border-border px-4 text-sm text-muted hover:text-foreground"
          >
            <Plus className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
            Add shot
          </button>
        )}
      </div>
    </div>
  );
});
