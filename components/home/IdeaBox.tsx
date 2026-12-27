"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { canWrite, StoryFields } from "@/components/new/StoryFields";
import { askToStart, EMPTY_DRAFT, readDraft, saveDraft } from "@/lib/episode-plan/draft";
import { usePrice } from "@/components/credits/PriceProvider";
import { writingPrice } from "@/lib/episode-plan/screenplay";

/** The main thing on Home: an idea goes in, and the next page builds the series. */
export function IdeaBox() {
  const { unit } = usePrice();
  const router = useRouter();
  const [story, setStory] = useState({
    showTitle: EMPTY_DRAFT.showTitle,
    source: EMPTY_DRAFT.source,
    script: EMPTY_DRAFT.script,
    anime: EMPTY_DRAFT.anime,
  });
  const [unfinished, setUnfinished] = useState<{ name: string; href: string } | null>(null);

  useEffect(() => {
    const saved = readDraft(null);
    if (saved?.plan) setUnfinished({ name: saved.showTitle || saved.plan.title, href: "/new" });
    else if (saved?.story) setUnfinished({ name: saved.showTitle || "your season story", href: "/writer" });
    else if (saved) setStory({ showTitle: saved.showTitle, source: saved.source, script: saved.script, anime: saved.anime });
    router.prefetch("/new");
  }, [router]);

  function start() {
    if (unfinished && !window.confirm(`Start over? The unfinished work on ${unfinished.name} will be lost.`)) {
      return;
    }
    saveDraft(null, { ...EMPTY_DRAFT, ...story });
    askToStart();
    router.push("/new");
  }

  return (
    <section className="rounded-xl border border-border bg-surface p-5 sm:p-8">
      <h1 className="font-display text-3xl tracking-tight text-foreground sm:text-4xl">Make a new series</h1>
      <p className="mt-2 max-w-xl text-sm text-muted">
        Tell your idea, paste a script or upload a screenplay. The Studio writes it like a film in short episodes, casts it, films it, scores it and
        gives you a finished episode to download.
      </p>
      <form
        className="mt-4"
        onSubmit={(event) => {
          event.preventDefault();
          start();
        }}
      >
        <StoryFields value={story} onChange={(patch) => setStory((now) => ({ ...now, ...patch }))} />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!canWrite(story)}>
            Build my series
          </Button>
          <p className="text-sm text-muted">{writingPrice(story.script?.text.length ?? 0, unit)}</p>
        </div>
      </form>
      <p className="mt-4 text-sm text-muted">
        Need a commercial instead?{" "}
        <Link href="/ads/new" className="focus-ring rounded text-foreground underline">
          Make an ad
        </Link>
      </p>
      {unfinished ? (
        <p className="mt-3 text-sm text-muted">
          Unfinished:{" "}
          <Link href={unfinished.href} className="focus-ring rounded text-foreground underline">
            {unfinished.name}
          </Link>
        </p>
      ) : null}
    </section>
  );
}
