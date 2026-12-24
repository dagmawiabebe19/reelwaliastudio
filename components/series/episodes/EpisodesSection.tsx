"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Archive, Clapperboard } from "lucide-react";
import {
  createEpisodeAction,
  setEpisodeStatusAction,
} from "@/app/(app)/series/[id]/actions";
import {
  deleteEpisodeAction,
  getEpisodeDeletePreviewAction,
} from "@/app/(app)/series/[id]/delete-actions";
import { Button } from "@/components/ui/Button";
import { DeleteConfirmButton } from "@/components/ui/DeleteConfirmButton";
import { EmptyState } from "@/components/ui/EmptyState";
import type { OutlineEpisode } from "@/lib/episode-plan/series";
import type { EpisodeStatus } from "@/lib/db/types";
import { episodeName } from "@/lib/export/names";

export type EpisodeCardData = {
  id: string;
  title: string;
  sort_order: number;
  logline: string | null;
  status: EpisodeStatus;
  updated_at: string;
  scene_count: number;
};

interface EpisodesSectionProps {
  seriesId: string;
  activeEpisodes: EpisodeCardData[];
  archivedEpisodes: EpisodeCardData[];
  /** The whole season as first planned. Episodes already made are skipped. */
  outline: OutlineEpisode[];
}

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  }).format(new Date(iso));
}

export function EpisodesSection({
  seriesId,
  activeEpisodes,
  archivedEpisodes,
  outline,
}: EpisodesSectionProps) {
  const router = useRouter();
  const [showArchived, setShowArchived] = useState(false);
  const [showAllPlanned, setShowAllPlanned] = useState(false);
  const [pending, startTransition] = useTransition();
  const episodes = showArchived ? archivedEpisodes : activeEpisodes;

  const made = activeEpisodes.length + archivedEpisodes.length;
  const planned = outline.map((episode, i) => ({ ...episode, number: i + 1 })).slice(made);
  const upcoming = showAllPlanned ? planned : planned.slice(0, 3);

  function createBlank() {
    const formData = new FormData();
    formData.set("title", `Episode ${activeEpisodes.length + archivedEpisodes.length + 1}`);
    startTransition(async () => {
      const result = await createEpisodeAction(seriesId, formData);
      if (result.error) alert(result.error);
      else router.refresh();
    });
  }

  function toggleArchive(episodeId: string, status: EpisodeStatus) {
    startTransition(async () => {
      const next = status === "active" ? "archived" : "active";
      const result = await setEpisodeStatusAction(episodeId, seriesId, next);
      if (result.error) alert(result.error);
      else router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      {episodes.length === 0 ? (
        <EmptyState
          variant="panel"
          icon={showArchived ? Archive : Clapperboard}
          title={showArchived ? "No archived episodes" : "No episodes yet"}
          description={
            showArchived
              ? "Episodes you archive are kept here."
              : "Press New episode and paste an idea or a script."
          }
        />
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
          {episodes.map((ep) => (
            <li key={ep.id} className="flex items-center gap-2 pr-2">
              <Link
                href={`/series/${seriesId}/episodes/${ep.id}`}
                className="focus-ring min-w-0 flex-1 px-4 py-3 hover:bg-surface-elevated"
              >
                <span className="block truncate font-medium text-foreground">{episodeName(ep)}</span>
                <span className="block truncate text-xs text-muted">
                  {ep.scene_count} {ep.scene_count === 1 ? "shot" : "shots"} · {formatDate(ep.updated_at)}
                </span>
              </Link>
              <Button
                type="button"
                variant="ghost"
                onClick={() => toggleArchive(ep.id, ep.status)}
                disabled={pending}
                aria-label={`${ep.status === "active" ? "Archive" : "Restore"} ${episodeName(ep)}`}
              >
                {ep.status === "active" ? "Archive" : "Restore"}
              </Button>
              {showArchived ? (
                <DeleteConfirmButton
                  ariaLabel={`Delete episode ${episodeName(ep)}`}
                  className="!h-9 !w-9 !rounded-md !ring-1 !ring-border/60"
                  disabled={pending}
                  fetchPreview={() => getEpisodeDeletePreviewAction(ep.id, seriesId)}
                  onDelete={() => deleteEpisodeAction(ep.id, seriesId)}
                  onSuccess={() => router.refresh()}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {!showArchived && upcoming.length ? (
        <section>
          <h2 className="mb-2 text-base font-semibold text-foreground">Next episodes</h2>
          <ol className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
            {upcoming.map((episode, index) => (
              <li key={episode.number} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-foreground">
                    {episodeName({ sort_order: episode.number - 1, title: episode.title })}
                  </p>
                  <p className="text-sm text-muted">{episode.logline}</p>
                </div>
                {index === 0 ? (
                  <Link
                    href={`/new?series=${seriesId}&episode=${episode.number}`}
                    className="focus-ring studio-btn studio-btn-secondary shrink-0"
                  >
                    Write it
                  </Link>
                ) : null}
              </li>
            ))}
          </ol>
          {planned.length > 3 ? (
            <button
              type="button"
              onClick={() => setShowAllPlanned(!showAllPlanned)}
              className="focus-ring mt-2 rounded text-sm text-muted underline underline-offset-4 hover:text-foreground"
            >
              {showAllPlanned ? "Show fewer" : `Show all ${planned.length} planned episodes`}
            </button>
          ) : null}
        </section>
      ) : null}
      <div className="flex flex-wrap gap-4 text-sm text-muted">
        <button
          type="button"
          disabled={pending}
          onClick={createBlank}
          className="focus-ring rounded hover:text-foreground"
        >
          Start a blank episode
        </button>
        {archivedEpisodes.length || showArchived ? (
          <button
            type="button"
            onClick={() => setShowArchived(!showArchived)}
            className="focus-ring rounded hover:text-foreground"
          >
            {showArchived ? "Back to episodes" : `Show archived (${archivedEpisodes.length})`}
          </button>
        ) : null}
      </div>
    </div>
  );
}
