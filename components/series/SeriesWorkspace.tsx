"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Fold } from "@/components/ui/Fold";
import { useRegisterCopilotContext } from "@/components/copilot/CopilotWorkspaceProvider";
import { OrientationToggle } from "@/components/series/OrientationToggle";
import { SeriesBriefEditor } from "@/components/series/SeriesBriefEditor";
import { SeriesMemoryEditor } from "@/components/series/SeriesMemoryEditor";
import { ArtworkPanel } from "@/components/series/ArtworkPanel";
import { DownloadAllButton } from "@/components/series/DownloadAllButton";
import { HideShowButton } from "@/components/series/HideShowButton";
import { ShowTitle } from "@/components/series/ShowTitle";
import { SeriesSynopsis } from "@/components/series/SeriesSynopsis";
import { KeyArtSection } from "@/components/series/KeyArtSection";
import { ScreenplaySection, type ScreenplayCardData } from "@/components/series/ScreenplaySection";
import { IngredientsSection } from "@/components/series/ingredients/IngredientsSection";
import {
  EpisodesSection,
  type EpisodeCardData,
} from "@/components/series/episodes/EpisodesSection";
import type { OutlineEpisode } from "@/lib/episode-plan/series";
import type { Orientation, SeriesStatus } from "@/lib/db/types";
import type { ChatMessageData } from "@/components/series/copilot/CopilotPane";
import type { CharacterSheetCardData, EpisodeOption, IngredientCardData } from "@/lib/production/types";
import { SeriesReferenceStylePanel } from "@/components/series/SeriesReferenceStylePanel";
import type { Json } from "@/lib/db/database.types";

type Tab = "episodes" | "cast" | "poster" | "settings";

const TAB_LABELS: Record<Tab, string> = {
  episodes: "Episodes",
  cast: "Cast and places",
  poster: "Poster and banner",
  settings: "Settings",
};

interface SeriesWorkspaceProps {
  series: {
    id: string;
    title: string;
    slug: string;
    status: SeriesStatus;
    default_orientation: Orientation;
    brief_markdown: string;
    memory_markdown: string;
    reference_style?: string | null;
    restyle_cascade?: Json | null;
  };
  outline: OutlineEpisode[];
  synopsis: string;
  hidden: boolean;
  stats: {
    episodeCount: number;
  };
  counts: {
    total: number;
    characters: number;
    voices: number;
    outfits: number;
    locations: number;
    reference: number;
  };
  ingredients: IngredientCardData[];
  costumesByCharacter: Record<string, IngredientCardData[]>;
  sheetsByCharacter: Record<string, CharacterSheetCardData[]>;
  episodes: EpisodeOption[];
  characterSheets: Array<{
    id: string;
    name: string;
    character_id: string;
    character_name: string;
    costume_name: string | null;
    status: string;
    episode_ids: string[];
  }>;
  activeEpisodes: EpisodeCardData[];
  archivedEpisodes: EpisodeCardData[];
  chatMessages: ChatMessageData[];
  keyArtUrl?: string | null;
  keyArtPickableIngredients?: IngredientCardData[];
  screenplay?: ScreenplayCardData | null;
  screenplayDigest?: string | null;
  screenplayId?: string | null;
}

export function SeriesWorkspace({
  series,
  outline,
  synopsis,
  hidden,
  stats,
  counts,
  ingredients,
  costumesByCharacter,
  sheetsByCharacter,
  episodes,
  characterSheets,
  activeEpisodes,
  archivedEpisodes,
  chatMessages,
  keyArtUrl = null,
  keyArtPickableIngredients = [],
  screenplay = null,
  screenplayDigest = null,
  screenplayId = null,
}: SeriesWorkspaceProps) {
  const [tab, setTab] = useState<Tab>("episodes");

  const mentionIngredients = useMemo(
    () =>
      ingredients.map((i) => ({
        id: i.id,
        ref_tag: i.ref_tag,
        name: i.name,
        generation_status: i.generationStatus ?? undefined,
      })),
    [ingredients],
  );

  const copilotRegistration = useMemo(() => {
    const suggestions = [];
    if (stats.episodeCount > 0 && stats.episodeCount < 3) {
      suggestions.push({
        id: "episode-arc",
        message: "Early episodes set audience expectations — consider a stronger midpoint hook.",
      });
    }

    return {
      scopeType: "series" as const,
      scopeId: series.id,
      context: {
        seriesId: series.id,
        seriesTitle: series.title,
        defaultOrientation: series.default_orientation,
        briefMarkdown: series.brief_markdown,
        seriesMemoryMarkdown: series.memory_markdown,
        ingredients: ingredients.map((i) => ({
          id: i.id,
          ref_tag: i.ref_tag,
          name: i.name,
          kind: i.kind,
          character_id: i.characterId,
          generation_status: i.generationStatus ?? undefined,
        })),
        characterSheets,
        workspace: {
          view: tab === "cast" ? "ingredients" : tab,
          viewLabel: TAB_LABELS[tab],
        },
        screenplayId: screenplayId ?? undefined,
        screenplayDigest: screenplayDigest ?? undefined,
      },
      ingredients: mentionIngredients,
      initialMessages: chatMessages,
      suggestions,
    };
  }, [
    tab,
    series.id,
    series.title,
    series.default_orientation,
    series.brief_markdown,
    series.memory_markdown,
    ingredients,
    characterSheets,
    chatMessages,
    mentionIngredients,
    stats.episodeCount,
    screenplayId,
    screenplayDigest,
  ]);

  useRegisterCopilotContext(copilotRegistration);

  return (
    <section>
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <ShowTitle key={series.title} seriesId={series.id} initial={series.title} />
        <div className="flex flex-wrap items-center gap-2">
          <DownloadAllButton seriesId={series.id} />
          <HideShowButton seriesId={series.id} hidden={hidden} />
          <Link
            href={`/new?series=${series.id}`}
            className="focus-ring studio-btn studio-btn-primary"
          >
            New episode
          </Link>
        </div>
      </header>

      <SeriesSynopsis key={synopsis} seriesId={series.id} initial={synopsis} />

      <nav aria-label="Show" className="mb-6 flex gap-1 border-b border-border">
        {(Object.keys(TAB_LABELS) as Tab[]).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            aria-current={tab === key ? "page" : undefined}
            className={`focus-ring border-b-2 px-3 py-2 text-sm transition-colors ${
              tab === key
                ? "border-accent font-medium text-foreground"
                : "border-transparent text-muted hover:text-foreground"
            }`}
          >
            {TAB_LABELS[key]}
          </button>
        ))}
      </nav>

      {tab === "episodes" ? (
        <EpisodesSection
          outline={outline}
          seriesId={series.id}
          activeEpisodes={activeEpisodes}
          archivedEpisodes={archivedEpisodes}
        />
      ) : null}

      {tab === "cast" ? (
        <IngredientsSection
          seriesId={series.id}
          ingredients={ingredients}
          counts={counts}
          costumesByCharacter={costumesByCharacter}
          sheetsByCharacter={sheetsByCharacter}
          episodes={episodes}
        />
      ) : null}

      {tab === "poster" ? (
        <div className="space-y-4">
          <ArtworkPanel seriesId={series.id} title={series.title} pictures={keyArtPickableIngredients} />
          <KeyArtSection
            seriesId={series.id}
            keyArtUrl={keyArtUrl}
            pickableIngredients={keyArtPickableIngredients}
          />
        </div>
      ) : null}

      {tab === "settings" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-3">
            <p className="text-sm font-medium text-foreground">Video shape</p>
            <OrientationToggle seriesId={series.id} value={series.default_orientation} />
          </div>
          <Fold title="Look and style">
            <SeriesReferenceStylePanel
              seriesId={series.id}
              initialReferenceStyle={series.reference_style ?? null}
              restyleCascade={series.restyle_cascade ?? null}
              characterCount={counts.characters}
            />
          </Fold>
          <Fold title="Show notes">
            <SeriesBriefEditor seriesId={series.id} initialMarkdown={series.brief_markdown} />
          </Fold>
          <Fold title="Story facts to remember">
            <SeriesMemoryEditor seriesId={series.id} initialMarkdown={series.memory_markdown} />
          </Fold>
          <Fold title="Full screenplay">
            <ScreenplaySection seriesId={series.id} screenplay={screenplay} />
          </Fold>
        </div>
      ) : null}
    </section>
  );
}
