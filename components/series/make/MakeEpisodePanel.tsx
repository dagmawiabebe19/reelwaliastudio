"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Download, Loader2, Play, X } from "lucide-react";
import {
  makeEpisodeAction,
  makePicturesAction,
} from "@/app/(app)/series/[id]/episodes/[episodeId]/make-actions";
import { exportEpisodeFilmAction } from "@/app/(app)/series/[id]/episodes/[episodeId]/export-actions";
import { Button } from "@/components/ui/Button";
import { ICON_SM, ICON_STROKE } from "@/components/ui/icon";
import { formatUsd } from "@/lib/credits/format";
import { nextStep, type MakeStatus, type NextStep } from "@/lib/episode-runs/status";

const STEPS = ["Pictures", "Clips", "Final episode"];
const STEP_INDEX: Record<NextStep, number> = {
  empty: 0,
  pictures: 0,
  "pictures-busy": 0,
  make: 1,
  making: 1,
  joining: 2,
  update: 2,
  done: 3,
};

export function MakeEpisodePanel({
  episodeId,
  seriesId,
  orientation,
  refreshKey,
  onShowCast,
  initialStatus = null,
}: {
  episodeId: string;
  seriesId: string;
  orientation: "portrait" | "landscape";
  /** Changes when a shot or clip changes, so the price and step stay right. */
  refreshKey: string;
  onShowCast: () => void;
  initialStatus?: MakeStatus | null;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<MakeStatus | null>(initialStatus);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [watching, setWatching] = useState(false);
  const seen = useRef("");

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/episode/${episodeId}/make`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setStatus(body as MakeStatus);
      return body as MakeStatus;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not load this episode.");
      return null;
    }
  }, [episodeId]);

  const step = status ? nextStep(status) : null;
  const waiting =
    step === "making" || step === "joining" || step === "pictures-busy" || Boolean(status?.running);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => void load(), 8000);
    return () => window.clearInterval(timer);
  }, [waiting, load]);

  // Refresh the shots below when something finishes.
  const fingerprint = status
    ? `${status.finished}:${status.running}:${status.pictures.items.map((i) => i.name + i.busy).join()}:${status.film?.id}`
    : "";
  useEffect(() => {
    if (seen.current && fingerprint && seen.current !== fingerprint) router.refresh();
    if (fingerprint) seen.current = fingerprint;
  }, [fingerprint, router]);

  async function run(action: () => Promise<{ error?: string } | object>) {
    setBusy(true);
    setError(null);
    try {
      const result = (await action()) as { error?: string };
      if (result.error) setError(result.error);
    } catch {
      setError("The connection dropped. Check the status before trying again.");
    }
    await load();
    setBusy(false);
    router.refresh();
  }

  if (!status || !step) {
    return (
      <div className="border-b border-border px-4 py-3 text-sm text-muted" role="status">
        {error ?? "Checking what's next…"}
      </div>
    );
  }
  if (step === "empty") return null;

  const { pictures } = status;
  const failedPictures = pictures.items.filter((item) => item.failed);
  const left = status.shots - status.finished;
  const copy: Record<Exclude<NextStep, "empty">, { title: string; text: string }> = {
    pictures: {
      title: "Make the cast and place pictures",
      text: `Still needed: ${pictures.items.map((item) => item.name).join(", ")}. They keep faces and places the same in every clip.`,
    },
    "pictures-busy": {
      title: "Making the cast and place pictures",
      text: `Working on ${pictures.items.map((item) => item.name).join(", ")}. This takes a few minutes.`,
    },
    make: left
      ? {
          title: status.finished ? `${left} of ${status.shots} clips to go` : "Ready to make",
          text: "Check the cast and shots first. Then the Studio makes every clip, checks its quality, and adds one music track and the final mix.",
        }
      : {
          title: "All clips are ready",
          text: "The last step joins them and adds the music, room sound and colour.",
        },
    making: {
      title: `Making your episode: ${status.finished} of ${status.shots} clips ready`,
      text: checkingText(status.checks),
    },
    joining: {
      title:
        status.finishing === "sound"
          ? "Adding music and room sound"
          : status.finishing === "mixing"
            ? "Mixing the final episode"
            : "Joining the clips",
      text:
        status.finishing === "mixing"
          ? "Balancing voices, music and colour. You can close this page."
          : "Almost done. You can close this page.",
    },
    update: {
      title: "You changed a clip",
      text: "Update the final episode to use it. Music is only made again if the length changed.",
    },
    done: {
      title: "Your episode is ready",
      text: status.film?.note ?? "Watch it. To replace a clip, pick that shot below and generate it again.",
    },
  };
  const current = STEP_INDEX[step];
  const problems = error
    ? [error]
    : step === "make" && status.problems.length
      ? status.problems.map((p) => `${p.title}: ${p.reason}`)
      : failedPictures.length && step === "pictures"
        ? failedPictures.map((p) => `${p.name}: ${p.failed}`)
        : status.run?.message && step !== "done" && step !== "update"
          ? [status.run.message]
          : status.joinError && step !== "done"
            ? [status.joinError]
            : [];

  return (
    <section aria-label="Next step" className="shrink-0 border-b border-border bg-surface px-4 py-3">
      <ol className="mb-2 flex gap-4 text-xs text-muted">
        {STEPS.map((label, index) => (
          <li
            key={label}
            aria-current={index === current ? "step" : undefined}
            className={`flex items-center gap-1 ${index === current ? "font-semibold text-foreground" : ""}`}
          >
            {index < current ? (
              <Check className="h-3 w-3" strokeWidth={ICON_STROKE} aria-label="Done" />
            ) : (
              <span>{index + 1}.</span>
            )}
            {label}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-[14rem] flex-1" aria-live="polite">
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            {waiting && step !== "make" ? (
              <Loader2 className={`${ICON_SM} animate-spin`} aria-hidden />
            ) : null}
            {copy[step].title}
          </h2>
          <p className="text-sm text-muted">{copy[step].text}</p>
          {step === "make" && status.remakeUsd > 0 ? (
            <p className="text-sm text-muted">
              Up to {formatUsd(status.remakeUsd)} more, only if a clip fails the quality check and is made again.
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {step === "make" && left > 0 ? (
            <Button variant="secondary" type="button" onClick={onShowCast}>
              See cast
            </Button>
          ) : null}
          {step === "pictures" ? (
            <Button
              type="button"
              disabled={busy}
              onClick={() => void run(() => makePicturesAction(episodeId))}
            >
              Make pictures · {formatUsd(pictures.costUsd)}
            </Button>
          ) : null}
          {step === "make" ? (
            <Button
              type="button"
              disabled={busy || status.problems.length > 0}
              onClick={() =>
                void run(() => 
                  makeEpisodeAction({
                    episodeId,
                    approvedUsd: status.costUsd,
                    approvedRemakeUsd: status.remakeUsd,
                  }),
                )
              }
            >
              {busy
                ? "Starting…"
                : left
                  ? `Make episode · ${formatUsd(status.costUsd)}`
                  : `Finish episode · ${formatUsd(status.costUsd)}`}
            </Button>
          ) : null}
          {step === "update" ? (
            <Button
              type="button"
              disabled={busy}
              onClick={() => void run(() => exportEpisodeFilmAction(episodeId, seriesId, status.costUsd))}
            >
              {status.costUsd > 0 ? `Update episode · ${formatUsd(status.costUsd)}` : "Update episode"}
            </Button>
          ) : null}
          {status.film ? (
            <>
              <Button variant="secondary" type="button" onClick={() => setWatching(true)}>
                <Play className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
                {step === "done" ? "Watch" : "Watch last version"}
              </Button>
              {step === "done" ? (
                <a href={status.film.downloadUrl} className="focus-ring studio-btn studio-btn-primary">
                  <Download className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
                  Download episode
                </a>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
      {problems.length ? (
        <ul role="alert" className="mt-2 max-h-28 space-y-1 overflow-y-auto text-sm text-red-300">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      {step === "done" && status.checks.notes.length ? (
        <ul className="mt-2 space-y-1 text-sm text-amber-200">
          {status.checks.notes.map((note) => (
            <li key={note.title}>
              Look at {note.title}: {note.problems.join(" ")}
            </li>
          ))}
        </ul>
      ) : null}
      {watching && status.film ? (
        <FilmDialog
          url={status.film.watchUrl}
          downloadUrl={status.film.downloadUrl}
          portrait={orientation === "portrait"}
          onClose={() => setWatching(false)}
        />
      ) : null}
    </section>
  );
}

function checkingText(checks: MakeStatus["checks"]): string {
  if (checks.remaking.length) return `Making a clip again because it failed the quality check: ${checks.remaking.join(", ")}.`;
  if (checks.checking) return "Checking faces, picture and sound quality. You can close this page.";
  return "You can close this page. Each clip is checked, then joined with music by itself.";
}

function FilmDialog({
  url,
  downloadUrl,
  portrait,
  onClose,
}: {
  url: string;
  downloadUrl: string;
  portrait: boolean;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // Links are renewed while the page is open. Keep the first so playback isn't interrupted.
  const [source] = useState(url);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label="Final episode"
      className="m-auto rounded-xl border border-border bg-surface p-3 text-foreground backdrop:bg-black/80"
    >
      <video
        src={source}
        controls
        autoPlay
        playsInline
        className={`rounded-lg bg-black ${portrait ? "aspect-[9/16] h-[75dvh]" : "aspect-video w-[min(90vw,60rem)]"} max-w-full`}
      />
      <div className="mt-3 flex justify-between gap-2">
        <Button variant="secondary" type="button" onClick={() => ref.current?.close()}>
          <X className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
          Close
        </Button>
        <a href={downloadUrl} className="focus-ring studio-btn studio-btn-primary">
          Download episode
        </a>
      </div>
    </dialog>
  );
}
