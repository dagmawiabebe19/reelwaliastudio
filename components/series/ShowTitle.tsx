"use client";

import { Pencil } from "lucide-react";
import { useState, useTransition } from "react";
import { renameShowAction } from "@/app/(app)/series/[id]/actions";
import { Button } from "@/components/ui/Button";
import { MAX_SHOW_TITLE } from "@/lib/episode-plan/series";

/** The show's name, which can be changed in place. */
export function ShowTitle({ seriesId, initial }: { seriesId: string; initial: string }) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function save() {
    setError("");
    startTransition(async () => {
      const result = await renameShowAction(seriesId, draft ?? "");
      if (result.title === undefined) {
        setError(result.error ?? "Save failed.");
        return;
      }
      setSaved(result.title);
      setDraft(null);
    });
  }

  function cancel() {
    setError("");
    setDraft(null);
  }

  if (draft === null) {
    return (
      <div className="flex min-w-0 items-center gap-2">
        <h1 className="font-display text-3xl tracking-tight text-foreground">{saved}</h1>
        <button
          type="button"
          onClick={() => setDraft(saved)}
          aria-label="Change the title"
          title="Change the title"
          className="focus-ring flex size-9 shrink-0 items-center justify-center rounded text-muted hover:text-foreground"
        >
          <Pencil className="size-4" aria-hidden />
        </button>
      </div>
    );
  }

  return (
    <form
      className="w-full max-w-xl"
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending) save();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <input
          autoFocus
          aria-label="Show title"
          className="studio-input min-w-0 flex-1 basis-56"
          value={draft}
          maxLength={MAX_SHOW_TITLE}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !pending) cancel();
          }}
        />
        <Button type="submit" disabled={pending || !draft.trim()}>
          {pending ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="ghost" onClick={cancel} disabled={pending}>
          Cancel
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-foreground">
          {error}
        </p>
      ) : null}
    </form>
  );
}
