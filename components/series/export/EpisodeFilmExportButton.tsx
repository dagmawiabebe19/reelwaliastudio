"use client";

import { useEffect, useState } from "react";
import { Clapperboard, Download } from "lucide-react";
import { exportEpisodeFilmAction } from "@/app/(app)/series/[id]/episodes/[episodeId]/export-actions";
import { ICON_MD, ICON_STROKE } from "@/components/ui/icon";

type FilmStatus = {
  status: "none" | "pending" | "ready" | "failed";
  error_message?: string | null;
  downloadUrl?: string | null;
};

export function EpisodeFilmExportButton({
  episodeId,
  seriesId,
  compact = false,
}: {
  episodeId: string;
  seriesId: string;
  compact?: boolean;
}) {
  const [film, setFilm] = useState<FilmStatus>({ status: "none" });
  const [starting, setStarting] = useState(false);
  const pending = starting || film.status === "pending";

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const load = async () => {
      let next: FilmStatus | null = null;
      try {
        const response = await fetch(`/api/export/episode/${episodeId}/film`, { cache: "no-store" });
        if (response.ok) next = (await response.json()) as FilmStatus;
      } catch {
        // Keep the last known status and try again.
      }
      if (cancelled) return;
      if (next) setFilm(next);
      if ((next?.status ?? film.status) === "pending") timer = window.setTimeout(load, 5000);
    };
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [episodeId, film.status]);

  async function start() {
    setStarting(true);
    const result = await exportEpisodeFilmAction(episodeId, seriesId);
    setStarting(false);
    setFilm(
      "error" in result && result.error
        ? { status: "failed", error_message: result.error }
        : { status: "pending" },
    );
  }

  const buttonClass = compact ? "studio-toolbar-btn" : "studio-btn studio-btn-primary";

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => void start()}
        aria-label={pending ? "Making film" : "Make film"}
        title="Join the takes marked “In the film” into one video"
        className={`${buttonClass} disabled:opacity-50`}
      >
        {compact ? <Clapperboard className={ICON_MD} strokeWidth={ICON_STROKE} aria-hidden /> : null}
        <span className={compact ? "hidden sm:inline" : undefined}>
          {pending ? "Making film…" : compact ? "Make film" : "Export starred takes film"}
        </span>
      </button>
      {!pending && film.status === "ready" && film.downloadUrl ? (
        <a href={film.downloadUrl} target="_blank" rel="noreferrer" className={buttonClass}>
          <Download className={ICON_MD} strokeWidth={ICON_STROKE} aria-hidden />
          Latest film
        </a>
      ) : null}
      {!pending && film.status === "failed" ? (
        <span role="alert" className="max-w-xs text-xs text-red-300">
          {film.error_message ?? "The film could not be made."}
        </span>
      ) : null}
    </span>
  );
}
