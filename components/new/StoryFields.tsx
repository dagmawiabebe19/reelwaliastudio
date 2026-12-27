"use client";

import { useRef, useState } from "react";
import { FileText, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ICON_SM, ICON_STROKE } from "@/components/ui/icon";
import type { Draft } from "@/lib/episode-plan/draft";
import { readPdf } from "@/lib/episode-plan/read-pdf";
import { MAX_SOURCE_CHARS } from "@/lib/episode-plan/screenplay";

type Story = Pick<Draft, "showTitle" | "source" | "script" | "anime">;

const STYLES = [
  { anime: false, label: "Realistic", note: "Looks filmed with real actors." },
  { anime: true, label: "Anime", note: "Hand-drawn 2D. Costs about the same to make." },
];

/** Title, idea and screenplay for a new series. Used on Home and on the new series page. */
export function StoryFields({
  value,
  onChange,
  tall = false,
}: {
  value: Story;
  onChange: (patch: Partial<Story>) => void;
  tall?: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { script } = value;

  async function pick(file: File) {
    setReading(true);
    setError(null);
    try {
      onChange({ script: await readPdf(file) });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "This PDF could not be read.");
    }
    setReading(false);
  }

  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="mb-1 block text-sm font-medium text-foreground">Style</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {STYLES.map((style) => (
            <label
              key={style.label}
              className="flex cursor-pointer gap-3 rounded-lg border border-border bg-surface-elevated px-3 py-2.5 text-sm focus-within:border-foreground has-[:checked]:border-foreground"
            >
              <input
                type="radio"
                name="show-style"
                className="mt-1 accent-current"
                checked={value.anime === style.anime}
                onChange={() => onChange({ anime: style.anime })}
              />
              <span>
                <span className="block font-medium text-foreground">{style.label}</span>
                <span className="block text-muted">{style.note}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-foreground">Title</span>
        <input
          className="studio-input"
          value={value.showTitle}
          maxLength={120}
          placeholder="Leave empty and one is suggested"
          onChange={(event) => onChange({ showTitle: event.target.value })}
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-sm font-medium text-foreground">
          {script ? "Notes for the writer (optional)" : "Your idea or script"}
        </span>
        <textarea
          className={`studio-input resize-y ${script ? "!min-h-20" : tall ? "!min-h-56" : "!min-h-32"}`}
          value={value.source}
          maxLength={MAX_SOURCE_CHARS}
          placeholder={
            script
              ? "Example: Make Sara the hero, and keep the wedding scene."
              : "Example: Sara finds her sister's ring in her husband's car the night before the wedding."
          }
          onChange={(event) => onChange({ source: event.target.value })}
        />
      </label>
      <input
        ref={picker}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        aria-label="Screenplay PDF"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void pick(file);
        }}
      />
      {script ? (
        <div className="flex items-center gap-3 rounded-lg border border-border bg-surface-elevated px-3 py-2">
          <FileText className={`${ICON_SM} shrink-0`} strokeWidth={ICON_STROKE} aria-hidden />
          <div className="min-w-0 flex-1 text-sm" role="status">
            <p className="truncate font-medium text-foreground">{script.name}</p>
            <p className="text-muted">
              {script.pages} {script.pages === 1 ? "page" : "pages"} read. It will be adapted into short episodes first.
            </p>
          </div>
          <button
            type="button"
            className="focus-ring studio-icon-btn"
            aria-label={`Remove ${script.name}`}
            onClick={() => onChange({ script: null })}
          >
            <X className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
          </button>
        </div>
      ) : (
        <Button type="button" variant="secondary" disabled={reading} onClick={() => picker.current?.click()}>
          <Upload className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
          {reading ? "Reading the PDF…" : "Upload a screenplay (PDF)"}
        </Button>
      )}
      {error ? (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Enough to start writing from. */
export const canWrite = (story: Pick<Draft, "source" | "script">) =>
  Boolean(story.script) || story.source.trim().length >= 20;
