"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { checkStoryAction, chooseApproachAction, readStoryAction, writeStoryAction } from "@/app/(app)/new/actions";
import { usePrice } from "@/components/credits/PriceProvider";
import type { StoryShow } from "@/components/new/NewStory";
import { canWrite, StoryFields } from "@/components/new/StoryFields";
import { Button } from "@/components/ui/Button";
import { ICON_SM } from "@/components/ui/icon";
import { SeasonStoryView } from "@/components/writer/SeasonStoryView";
import { askToStart, EMPTY_DRAFT, readDraft, saveDraft, type Draft } from "@/lib/episode-plan/draft";
import { writingPrice } from "@/lib/episode-plan/screenplay";
import { MAX_STORY_NOTES } from "@/lib/writer/story";

/** Where a season is worked out in words. No pictures and no video are ever made here. */
export function StoryRoom({
  show,
  shows,
  made,
  initialDraft = null,
}: {
  show: StoryShow | null;
  shows: { id: string; title: string }[];
  /** Episodes the show already has. */
  made: number;
  initialDraft?: Draft | null;
}) {
  const router = useRouter();
  const { unit } = usePrice();
  const showId = show?.id ?? null;
  const [draft, setDraft] = useState<Draft>(initialDraft ?? { ...EMPTY_DRAFT, story: show?.bible.story ?? null });
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState<"story" | "readers" | "notes" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const saved = initialDraft ? null : readDraft(showId);
    if (saved) setDraft({ ...saved, story: saved.story ?? show?.bible.story ?? null });
    setLoaded(true);
  }, [initialDraft, show, showId]);
  useEffect(() => {
    if (loaded) saveDraft(showId, draft);
  }, [draft, loaded, showId]);

  const change = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const { story } = draft;
  const chars = show ? show.scriptChars : (draft.script?.text.length ?? 0);
  const request = {
    seriesId: showId,
    film: show?.film ?? draft.film,
    anime: draft.anime,
    source: draft.source,
    title: draft.showTitle.trim(),
    script: draft.script?.text ?? "",
  };
  // A script written from an older story no longer fits, so it goes when the story changes.
  const mayReplaceScript = () =>
    !draft.plan || window.confirm("You have an unapproved script from the old story. Changing the story removes it. Continue?");

  async function check(current: unknown, asked: string) {
    setBusy(asked ? "notes" : "readers");
    try {
      // The user's own notes go straight to the writer.
      const read = asked ? { problems: [] } : await readStoryAction({ ...request, story: current });
      if (!("problems" in read)) {
        setError(read.error || "The story check could not run.");
        setBusy(null);
        return;
      }
      if (!asked && !read.problems.length) {
        change({ readerNotes: [] });
        setBusy(null);
        return;
      }
      const result = await checkStoryAction({ ...request, story: current, notes: asked, problems: read.problems });
      if ("story" in result && result.story) {
        change({ story: result.story, readerNotes: result.notes, approach: "", plan: null, test: null, fixes: null });
        setNotes("");
      } else setError(("error" in result && result.error) || "The story check could not run.");
    } catch {
      setError("The connection dropped. Your story is unchanged.");
    }
    setBusy(null);
  }

  async function write() {
    if (!mayReplaceScript()) return;
    setBusy("story");
    setError(null);
    try {
      const chosen = await chooseApproachAction({ ...request, story: null, for: "season" });
      if (!("approach" in chosen)) {
        setError(chosen.error || "The story could not be written.");
        setBusy(null);
        return;
      }
      const result = await writeStoryAction({ ...request, approach: chosen.approach });
      if ("story" in result && result.story) {
        change({ story: result.story, readerNotes: null, approach: "", plan: null, test: null, fixes: null });
        await check(result.story, "");
        return;
      }
      setError(("error" in result && result.error) || "The story could not be written.");
    } catch {
      setError("The connection dropped. Try again.");
    }
    setBusy(null);
  }

  if (busy) {
    return (
      <div className="mx-auto max-w-xl py-16" role="status">
        <h1 className="font-display text-3xl tracking-tight text-foreground">ReelWalia Writer</h1>
        <p className="mt-6 flex items-center gap-3 text-sm text-foreground">
          <Loader2 className={`${ICON_SM} animate-spin`} aria-hidden />
          {
            {
              story: "Trying four ways to build the season, then writing the best one",
              readers: "A separate reader is looking for anything that doesn't make sense",
              notes: "Rewriting the story with your notes",
            }[busy]
          }
        </p>
        <p className="mt-3 text-sm text-muted">This can take a few minutes. Keep this page open.</p>
      </div>
    );
  }

  const problem = error ? (
    <p role="alert" className="rounded-md border border-red-400/40 px-3 py-2 text-sm text-red-300">
      {error}
    </p>
  ) : null;
  const price = writingPrice(chars, unit, "story").split(". ")[0];
  const checkPrice = writingPrice(chars, unit, "check").split(". ")[0].replace("Writing usually", "Usually");

  if (!story) {
    return (
      <form
        className="mx-auto max-w-2xl space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          void write();
        }}
      >
        <header>
          <h1 className="font-display text-3xl tracking-tight text-foreground">ReelWalia Writer</h1>
          <p className="mt-1 text-sm text-muted">
            Works out the whole season before any script: who the people are, why things happen and how it ends. Only words are
            made here.
          </p>
        </header>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-foreground">Story for</span>
          <select
            className="studio-select"
            value={showId ?? ""}
            onChange={(event) => router.push(event.target.value ? `/writer?series=${event.target.value}` : "/writer")}
          >
            <option value="">A new show</option>
            {shows.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        </label>
        {show ? (
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-foreground">What should happen next? (optional)</span>
            <textarea
              className="studio-input !min-h-32 resize-y"
              value={draft.source}
              placeholder="Example: I want Zuri to win the tower, but lose her best friend."
              onChange={(event) => change({ source: event.target.value })}
            />
            <span className="mt-1 block text-sm text-muted">
              {made
                ? `It reads the ${made} ${made === 1 ? "episode" : "episodes"} you already have and continues from them.`
                : "This show has no episodes yet."}
            </span>
          </label>
        ) : (
          <StoryFields value={draft} onChange={change} tall />
        )}
        {problem}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!show && !canWrite(draft)}>
            Write the story
          </Button>
          <p className="text-sm text-muted">{price}.</p>
        </div>
      </form>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-24">
      <header>
        <p className="text-sm text-muted">ReelWalia Writer</p>
        <h1 className="font-display text-3xl tracking-tight text-foreground">
          {show?.title || draft.showTitle || "Your season"}
        </h1>
      </header>

      <SeasonStoryView story={story} notes={draft.readerNotes} />

      {draft.readerNotes === null && !show?.bible.story ? (
        <p className="text-sm text-muted">
          Nobody has checked this story yet.{" "}
          <button
            type="button"
            className="focus-ring rounded text-foreground underline"
            onClick={() => {
              setError(null);
              void check(story, "");
            }}
          >
            Check it
          </button>{" "}
          {checkPrice}.
        </p>
      ) : null}

      <form
        className="space-y-3 rounded-lg border border-border bg-surface p-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!mayReplaceScript()) return;
          setError(null);
          void check(story, notes.trim());
        }}
      >
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-foreground">What should change?</span>
          <textarea
            className="studio-input !min-h-24 resize-y"
            value={notes}
            maxLength={MAX_STORY_NOTES}
            placeholder="Example: Kevin should really love her. Move the wedding to episode 3."
            onChange={(event) => setNotes(event.target.value)}
          />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" disabled={!notes.trim()}>
            Rewrite the story
          </Button>
          <p className="text-sm text-muted">{checkPrice}.</p>
        </div>
      </form>

      {problem}
      <footer className="sticky bottom-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-elevated p-4 pr-20 shadow-lg">
        <p className="grow basis-64 text-sm text-muted">
          {draft.plan ? "Your script is ready to check." : `${writingPrice(chars, unit, "script")}`}
        </p>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              if (window.confirm("Start over? This story will be lost unless its script was approved.")) {
                setDraft({ ...draft, story: null, readerNotes: null, approach: "", plan: null, test: null, fixes: null });
              }
            }}
          >
            Start over
          </Button>
          <Button
            type="button"
            onClick={() => {
              const source = draft.source || (show ? `Episode ${made + 1} of the season story.` : "");
              saveDraft(showId, { ...draft, source, story });
              if (!draft.plan) askToStart();
              router.push(showId ? `/new?series=${showId}` : "/new");
            }}
          >
            {draft.plan ? "Open the script" : `Write episode ${made + 1}`}
          </Button>
        </div>
      </footer>
    </div>
  );
}
