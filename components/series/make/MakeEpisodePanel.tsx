"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Download, Loader2, Play } from "lucide-react";
import {
  makeEpisodeAction,
  makePicturesAction,
} from "@/app/(app)/series/[id]/episodes/[episodeId]/make-actions";
import { exportEpisodeFilmAction } from "@/app/(app)/series/[id]/episodes/[episodeId]/export-actions";
import { useCopilotWorkspace } from "@/components/copilot/CopilotWorkspaceProvider";
import { ReviewDialog } from "@/components/series/make/ReviewDialog";
import { Button } from "@/components/ui/Button";
import { ICON_SM, ICON_STROKE } from "@/components/ui/icon";
import { usePrice } from "@/components/credits/PriceProvider";
import { adWords, nextStep, type MakeStatus, type NextStep } from "@/lib/episode-runs/status";

const STEPS = ["Pictures", "Clips", "Final episode", "Review"];
const STEP_INDEX: Record<NextStep, number> = {
  empty: 0,
  pictures: 0,
  "pictures-busy": 0,
  make: 1,
  making: 1,
  joining: 2,
  update: 2,
  noting: 3,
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
  const { show } = usePrice();
  const { setCopilotDraft, setCollapsed } = useCopilotWorkspace();
  const [status, setStatus] = useState<MakeStatus | null>(initialStatus);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [watching, setWatching] = useState(false);
  const [draft, setDraft] = useState("");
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
    step === "making" || step === "joining" || step === "pictures-busy" || step === "noting" || Boolean(status?.running);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    // A finished episode is checked slowly, because the co-pilot can start a redo too.
    if (!waiting && step !== "done") return;
    const timer = window.setInterval(() => void load(), waiting ? 8000 : 20_000);
    return () => window.clearInterval(timer);
  }, [waiting, step, load]);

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
  const openNotes = status.review?.notes.filter((note) => note.status === "open").length ?? 0;
  const reviewing = step === "done" || step === "noting";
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
          text: "Check the cast and shots first. Then the Studio makes every clip, checks it, edits the best moments together, adds music and the final mix, and Exec note watches it before you do.",
        }
      : {
          title: "All clips are ready",
          text: "The last step edits the best moments together and adds the music, room sound and colour.",
        },
    making: {
      title: `Making your episode: ${status.finished} of ${status.shots} clips ready`,
      text: checkingText(status.checks),
    },
    joining: {
      title:
        status.finishing === "edit"
          ? "Editing the episode"
          : status.finishing === "sound"
            ? "Adding music and room sound"
            : status.finishing === "mixing"
              ? "Mixing the final episode"
              : "Joining the clips",
      text:
        status.finishing === "edit"
          ? "Choosing the best moments of each clip and cutting them together. You can close this page."
          : status.finishing === "mixing"
            ? "Balancing voices, music and colour. You can close this page."
            : "Almost done. You can close this page.",
    },
    update: {
      title: "Your episode has newer clips",
      text: "Update it to edit the newest version of each scene, with music made to fit.",
    },
    noting: {
      title: "Exec note is checking your episode",
      text: "It writes down any faults it sees, with the time. You can already watch it and add your own notes.",
    },
    done: {
      title: openNotes ? `Your episode is ready, with ${openNotes} open note${openNotes === 1 ? "" : "s"}` : "Your episode is ready to review",
      text:
        status.film?.note ??
        (openNotes
          ? "Watch it, add your own notes, then redo it from the notes."
          : "Watch it and type notes where something is wrong, or download it."),
    },
  };
  const word = (text: string) => adWords(text, status.ad);
  const current = STEP_INDEX[step];
  const problems = error
    ? [error]
    : step === "make" && status.problems.length
      ? status.problems.map((p) => `${p.title}: ${p.reason}`)
      : failedPictures.length && step === "pictures"
        ? failedPictures.map((p) => `${p.name}: ${p.failed}`)
        : status.run?.message && step !== "update"
          ? [status.run.message]
          : status.joinError && !reviewing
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
            {word(label)}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-[14rem] flex-1" aria-live="polite">
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            {waiting && step !== "make" ? (
              <Loader2 className={`${ICON_SM} animate-spin`} aria-hidden />
            ) : null}
            {word(copy[step].title)}
          </h2>
          <p className="text-sm text-muted">{word(copy[step].text)}</p>
          {step === "make" && status.remakeCost > 0 ? (
            <p className="text-sm text-muted">
              Up to {show(status.remakeCost)} more, only if a clip fails its check and is made again.
            </p>
          ) : null}
          {step === "make" && status.freeRemakes ? (
            <p className="text-sm text-muted">If a clip fails our quality check, we make it again for free.</p>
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
              Make pictures · {show(pictures.cost)}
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
                    approved: status.cost,
                    approvedRemake: status.remakeCost,
                  }),
                )
              }
            >
              {busy
                ? "Starting…"
                : left
                  ? word(`Make episode · ${show(status.cost)}`)
                  : word(`Finish episode · ${show(status.cost)}`)}
            </Button>
          ) : null}
          {step === "update" ? (
            <Button
              type="button"
              disabled={busy}
              onClick={() => void run(() => exportEpisodeFilmAction(episodeId, seriesId, status.cost))}
            >
              {word(status.cost > 0 ? `Update episode · ${show(status.cost)}` : "Update episode")}
            </Button>
          ) : null}
          {status.film ? (
            <>
              <Button
                variant={reviewing ? undefined : "secondary"}
                type="button"
                onClick={() => setWatching(true)}
              >
                <Play className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
                {reviewing ? "Watch and add notes" : "Watch last version"}
              </Button>
              {reviewing ? (
                <a href={status.film.downloadUrl} className="focus-ring studio-btn studio-btn-secondary">
                  <Download className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
                  {word("Download episode")}
                </a>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
      {status.version && process.env.STUDIO_VERSION && status.version !== process.env.STUDIO_VERSION ? (
        <p role="status" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-amber-200">
          The Studio was updated while this page was open. Refresh before you make or redo anything.
          <Button variant="secondary" type="button" onClick={() => window.location.reload()}>
            Refresh
          </Button>
        </p>
      ) : null}
      {problems.length ? (
        <ul role="alert" className="mt-2 max-h-28 space-y-1 overflow-y-auto text-sm text-red-300">
          {problems.map((problem) => (
            <li key={problem}>{word(problem)}</li>
          ))}
        </ul>
      ) : null}
      {step === "done" && !status.review && status.checks.notes.length ? (
        <ul className="mt-2 space-y-1 text-sm text-amber-200">
          {status.checks.notes.map((note) => (
            <li key={note.title}>
              Look at {note.title}: {note.problems.join(" ")}
            </li>
          ))}
        </ul>
      ) : null}
      {watching && status.film ? (
        <ReviewDialog
          key={status.film.id}
          episodeId={episodeId}
          film={status.film}
          review={status.review}
          ad={status.ad}
          portrait={orientation === "portrait"}
          making={step === "making" || step === "joining"}
          draft={draft}
          onDraft={setDraft}
          onChanged={load}
          onAskCopilot={() => {
            setCopilotDraft(word("My notes are in. Redo the episode from them."));
            setCollapsed(false);
          }}
          onClose={() => setWatching(false)}
        />
      ) : null}
    </section>
  );
}

function checkingText(checks: MakeStatus["checks"]): string {
  if (checks.remaking.length) return `Making a clip again because it failed its check: ${checks.remaking.join(", ")}.`;
  if (checks.checking) return "Checking faces, picture and sound. You can close this page.";
  return "You can close this page. Each clip is checked, then joined with music by itself. Shots that carry on from each other are filmed one after another, so this can take longer.";
}
