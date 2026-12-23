"use client";

import Link from "next/link";
import {
  BookMarked,
  ChevronLeft,
  Menu,
  MessageSquare,
  MoreHorizontal,
  Volume2,
} from "lucide-react";
import { useCopilotWorkspace } from "@/components/copilot/CopilotWorkspaceProvider";
import { EpisodeFilmExportButton } from "@/components/series/export/EpisodeFilmExportButton";
import { EpisodeSwitcher } from "@/components/series/EpisodeSwitcher";
import { useStudioNav } from "@/components/sidebar/studio-nav-context";
import { useCloseDetailsOnOutsideClick } from "@/hooks/useCloseDetailsOnOutsideClick";
import { ICON_MD, ICON_STROKE } from "@/components/ui/icon";
import type { Episode } from "@/lib/db/types";

const menuItemClass =
  "focus-ring flex min-h-9 w-full items-center gap-2 rounded-md px-2.5 text-left text-sm text-foreground hover:bg-surface-raised";

interface EpisodeStudioChromeProps {
  seriesId: string;
  seriesTitle: string;
  episodeId: string;
  episodes: Episode[];
  audioLineCount: number;
  showAudio: boolean;
  onToggleAudio: () => void;
  showIngredients: boolean;
  onToggleIngredients: () => void;
  ingredientCount: number;
}

export function EpisodeStudioChrome({
  seriesId,
  seriesTitle,
  episodeId,
  episodes,
  audioLineCount,
  showAudio,
  onToggleAudio,
  showIngredients,
  onToggleIngredients,
  ingredientCount,
}: EpisodeStudioChromeProps) {
  const { openNav } = useStudioNav();
  const { toggleCollapsed, prefs } = useCopilotWorkspace();
  const moreRef = useCloseDetailsOnOutsideClick();

  function choose(action: () => void) {
    if (moreRef.current) moreRef.current.open = false;
    action();
  }

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-surface px-3">
      <button type="button" onClick={openNav} className="studio-toolbar-btn" aria-label="Menu" title="Menu">
        <Menu className={ICON_MD} strokeWidth={ICON_STROKE} aria-hidden />
      </button>
      <Link
        href={`/series/${seriesId}`}
        className="studio-toolbar-btn min-w-0 max-w-[10rem]"
        title={`Back to ${seriesTitle}`}
      >
        <ChevronLeft className={`${ICON_MD} shrink-0`} strokeWidth={ICON_STROKE} aria-hidden />
        <span className="hidden truncate sm:inline">{seriesTitle}</span>
      </Link>

      <div className="flex min-w-0 flex-1">
        <EpisodeSwitcher seriesId={seriesId} episodeId={episodeId} episodes={episodes} />
      </div>

      <EpisodeFilmExportButton episodeId={episodeId} seriesId={seriesId} compact />
      <details ref={moreRef} className="relative">
        <summary
          className="studio-toolbar-btn list-none [&::-webkit-details-marker]:hidden"
          aria-label="More"
          title="More"
        >
          <MoreHorizontal className={ICON_MD} strokeWidth={ICON_STROKE} aria-hidden />
        </summary>
        <div className="absolute right-0 top-full z-40 mt-2 w-52 rounded-lg border border-border bg-surface-elevated p-1 shadow-lg">
          <button type="button" onClick={() => choose(onToggleIngredients)} className={menuItemClass}>
            <BookMarked className={ICON_MD} strokeWidth={ICON_STROKE} aria-hidden />
            {showIngredients ? "Hide" : "Show"} cast and places
            {ingredientCount > 0 ? ` (${ingredientCount})` : ""}
          </button>
          <button type="button" onClick={() => choose(onToggleAudio)} className={menuItemClass}>
            <Volume2 className={ICON_MD} strokeWidth={ICON_STROKE} aria-hidden />
            {showAudio ? "Hide" : "Show"} voice lines
            {audioLineCount > 0 ? ` (${audioLineCount})` : ""}
          </button>
        </div>
      </details>
      <button
        type="button"
        onClick={toggleCollapsed}
        aria-pressed={!prefs.collapsed}
        className={`studio-toolbar-btn ${prefs.collapsed ? "" : "studio-toolbar-btn--active"}`}
      >
        <MessageSquare className={ICON_MD} strokeWidth={ICON_STROKE} aria-hidden />
        <span className="hidden sm:inline">Co-pilot</span>
      </button>
    </header>
  );
}
