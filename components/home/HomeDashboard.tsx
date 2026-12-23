"use client";

import Link from "next/link";
import { ChevronRight, Loader2 } from "lucide-react";
import { EpisodeThumbnail } from "@/components/home/EpisodeThumbnail";
import { usePollWhilePending } from "@/hooks/usePollWhilePending";
import type { HomeDashboardData } from "@/lib/dashboard/home-data";

export type HomeShow = { id: string; title: string };

export function HomeDashboard({
  recentEpisodes,
  generatingTakes,
  shows,
}: Pick<HomeDashboardData, "recentEpisodes" | "generatingTakes"> & { shows: HomeShow[] }) {
  const making = new Map<string, number>();
  for (const take of generatingTakes) {
    making.set(take.episodeId, (making.get(take.episodeId) ?? 0) + 1);
  }
  usePollWhilePending(making.size > 0, 8000);

  return (
    <div className="space-y-8">
      <section className="rounded-xl border border-border bg-surface p-6">
        <h1 className="font-display text-3xl tracking-tight text-foreground">Make an episode</h1>
        <p className="mt-1 max-w-xl text-sm text-muted">
          Paste an idea or a script. You approve the script and cast, then the cost. The Studio does
          the rest and gives you a finished video to download.
        </p>
        <Link href="/new" className="focus-ring studio-btn studio-btn-primary mt-4">
          New episode
        </Link>
      </section>

      {recentEpisodes.length ? (
        <section>
          <h2 className="mb-3 text-base font-semibold text-foreground">Continue</h2>
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
            {recentEpisodes.map((episode) => (
              <li key={episode.id}>
                <Link
                  href={`/series/${episode.seriesId}/episodes/${episode.id}`}
                  className="focus-ring flex items-center gap-3 px-4 py-2.5 hover:bg-surface-elevated"
                >
                  <EpisodeThumbnail
                    url={episode.thumbnailUrl}
                    initial={episode.thumbnailInitial}
                    className="size-11"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">{episode.title}</span>
                    <span className="block truncate text-sm text-muted">{episode.seriesTitle}</span>
                  </span>
                  {making.has(episode.id) ? (
                    <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted">
                      <Loader2 className="size-3.5 animate-spin" aria-hidden />
                      Making {making.get(episode.id)} {making.get(episode.id) === 1 ? "clip" : "clips"}
                    </span>
                  ) : (
                    <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {shows.length ? (
        <section>
          <h2 className="mb-3 text-base font-semibold text-foreground">Your shows</h2>
          <ShowList shows={shows.slice(0, 6)} />
          {shows.length > 6 ? (
            <Link href="/projects" className="mt-3 inline-block text-sm text-muted hover:text-foreground">
              See all {shows.length} shows
            </Link>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

export function ShowList({ shows }: { shows: HomeShow[] }) {
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {shows.map((show) => (
        <li key={show.id}>
          <Link
            href={`/series/${show.id}`}
            className="focus-ring flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-4 py-3 text-foreground hover:bg-surface-elevated"
          >
            <span className="truncate font-medium">{show.title}</span>
            <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}
