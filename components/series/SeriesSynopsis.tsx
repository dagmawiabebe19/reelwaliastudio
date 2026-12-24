"use client";

import { useState, useTransition } from "react";
import { updateSeriesSynopsisAction } from "@/app/(app)/series/[id]/actions";
import { Button } from "@/components/ui/Button";
import { MAX_SYNOPSIS } from "@/lib/episode-plan/series";

/** The show in one sentence, ready to copy. */
export function SeriesSynopsis({ seriesId, initial }: { seriesId: string; initial: string }) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();

  async function copy() {
    try {
      await navigator.clipboard.writeText(saved);
      setMessage("Copied");
      setTimeout(() => setMessage(""), 2000);
    } catch {
      setMessage("Could not copy. Select the text and copy it yourself.");
    }
  }

  function save() {
    const next = draft ?? "";
    setMessage("");
    startTransition(async () => {
      const result = await updateSeriesSynopsisAction(seriesId, next);
      if (result.synopsis === undefined) {
        setMessage(result.error ?? "Save failed.");
        return;
      }
      setSaved(result.synopsis);
      setDraft(null);
    });
  }

  return (
    <div className="mb-5 max-w-3xl">
      {draft === null ? (
        <p className={`select-text ${saved ? "text-foreground" : "text-muted"}`}>
          {saved || "No synopsis yet."}
        </p>
      ) : (
        <textarea
          aria-label="Synopsis"
          className="min-h-24 w-full resize-y rounded-lg border border-border bg-surface-elevated px-3 py-2 text-foreground focus-ring"
          value={draft}
          maxLength={MAX_SYNOPSIS}
          placeholder="The whole show in one sentence"
          onChange={(event) => setDraft(event.target.value)}
        />
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {draft === null ? (
          <>
            {saved ? (
              <Button type="button" variant="secondary" onClick={copy}>
                Copy synopsis
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setMessage("");
                setDraft(saved);
              }}
            >
              {saved ? "Edit" : "Write a synopsis"}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" onClick={save} disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setDraft(null)} disabled={pending}>
              Cancel
            </Button>
          </>
        )}
        <span className="text-sm text-muted" role="status">
          {message}
        </span>
      </div>
    </div>
  );
}
