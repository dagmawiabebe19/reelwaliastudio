"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { askToStart, EMPTY_DRAFT, readDraft, saveDraft, WRITING_PRICE } from "@/lib/episode-plan/draft";

/** The main thing on Home: an idea goes in, and the next page builds the series. */
export function IdeaBox() {
  const router = useRouter();
  const [idea, setIdea] = useState("");
  const [unfinished, setUnfinished] = useState<string | null>(null);

  useEffect(() => {
    const saved = readDraft(null);
    if (saved?.plan) setUnfinished(saved.showTitle || saved.plan.title);
    else if (saved) setIdea(saved.source);
    router.prefetch("/new");
  }, [router]);

  function start() {
    if (unfinished && !window.confirm(`Start over? The unfinished script for ${unfinished} will be lost.`)) {
      return;
    }
    saveDraft(null, { ...EMPTY_DRAFT, source: idea });
    askToStart();
    router.push("/new");
  }

  return (
    <section className="rounded-xl border border-border bg-surface p-5 sm:p-8">
      <h1 className="font-display text-3xl tracking-tight text-foreground sm:text-4xl">Make a new series</h1>
      <p className="mt-2 max-w-xl text-sm text-muted" id="idea-help">
        Tell your idea or paste a script. The Studio writes it, casts it, films it, scores it and
        gives you a finished episode to download.
      </p>
      <form
        className="mt-4"
        onSubmit={(event) => {
          event.preventDefault();
          start();
        }}
      >
        <textarea
          aria-label="Your idea or script"
          aria-describedby="idea-help"
          className="studio-input !min-h-32 resize-y"
          value={idea}
          placeholder="Example: Sara finds her sister's ring in her husband's car the night before the wedding."
          onChange={(event) => setIdea(event.target.value)}
        />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={idea.trim().length < 20}>
            Build my series
          </Button>
          <p className="text-sm text-muted">{WRITING_PRICE}</p>
        </div>
      </form>
      {unfinished ? (
        <p className="mt-3 text-sm text-muted">
          Unfinished:{" "}
          <Link href="/new" className="focus-ring rounded text-foreground underline">
            {unfinished}
          </Link>
        </p>
      ) : null}
    </section>
  );
}
