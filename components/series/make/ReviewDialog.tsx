"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Loader2, X } from "lucide-react";
import {
  addNoteAction,
  changeNoteAction,
  redoFromNotesAction,
  runExecNoteAction,
} from "@/app/(app)/series/[id]/episodes/[episodeId]/review-actions";
import { Button } from "@/components/ui/Button";
import { ICON_SM, ICON_STROKE } from "@/components/ui/icon";
import { usePrice } from "@/components/credits/PriceProvider";
import { adWords } from "@/lib/episode-runs/status";
import { timecode, type NoteTarget, type NoteTopic, type NoteView, type ReviewStatus } from "@/lib/review/rules";

const TARGETS: Array<{ value: NoteTarget; label: string }> = [
  { value: "shot", label: "Remake this shot" },
  { value: "edit", label: "Fix the edit" },
  { value: "quieter", label: "Music too loud" },
  { value: "louder", label: "Music too quiet" },
  { value: "music", label: "Make different music" },
  { value: "none", label: "Reminder only" },
];
const TOPICS: Record<NoteTopic, string> = {
  story: "Story",
  costume: "Costume",
  dialogue: "Dialogue",
  cast: "Cast",
  place: "Place",
  picture: "Picture",
  edit: "Edit",
  sound: "Sound",
};
const FIELD =
  "focus-ring w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted";

type Result = { error?: string } | object;

/** Watch the finished episode, read Exec note's notes, add your own and redo it. */
export function ReviewDialog({
  episodeId,
  film,
  review,
  portrait,
  making,
  ad,
  draft,
  onDraft,
  onChanged,
  onAskCopilot,
  onClose,
}: {
  episodeId: string;
  film: { id: string; watchUrl: string; downloadUrl: string };
  review: ReviewStatus | null;
  portrait: boolean;
  /** A new version is being made, so a redo has to wait. */
  making: boolean;
  /** One version of an ad, not an episode. */
  ad?: boolean;
  /** Kept by the page, so closing this never loses what you typed. */
  draft: string;
  onDraft: (text: string) => void;
  onChanged: () => Promise<unknown>;
  onAskCopilot: () => void;
  onClose: () => void;
}) {
  const { show } = usePrice();
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  // Links are renewed while the page is open. Keep the first so playback isn't interrupted.
  const [source] = useState(film.watchUrl);
  const [now, setNow] = useState(0);
  const [target, setTarget] = useState<NoteTarget | "auto">("auto");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function run(action: () => Promise<Result>): Promise<boolean> {
    setBusy(true);
    setError(null);
    let ok = false;
    try {
      const result = (await action()) as { error?: string };
      if (result.error) setError(result.error);
      else ok = true;
    } catch {
      setError("The connection dropped. Check your notes before trying again.");
    }
    await onChanged();
    setBusy(false);
    return ok;
  }

  async function add() {
    const at = video.current?.currentTime ?? now;
    if (await run(() => addNoteAction({ episodeId, exportId: film.id, at, body: draft, target }))) onDraft("");
  }

  function jump(at: number) {
    if (!video.current) return;
    video.current.currentTime = at;
    video.current.pause();
    setNow(at);
  }

  const open = review?.notes.filter((note) => note.status === "open" || note.status === "redoing") ?? [];
  const closed = review?.notes.filter((note) => note.status === "redone" || note.status === "dismissed") ?? [];
  const redo = review?.redo ?? null;
  const row = (note: NoteView) => (
    <NoteRow
      key={note.id}
      note={note}
      busy={busy}
      onJump={() => jump(note.at)}
      onChange={(change) => run(() => changeNoteAction({ episodeId, noteId: note.id, change }))}
    />
  );

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-label={adWords("Review episode", ad)}
      className="m-auto max-h-[96dvh] w-[min(96vw,72rem)] overflow-y-auto rounded-xl border border-border bg-surface p-3 text-foreground backdrop:bg-black/80"
    >
      <div className={`flex flex-col gap-4 ${portrait ? "md:flex-row" : "lg:flex-row"}`}>
        <div className={portrait ? "shrink-0 self-center md:self-start" : "min-w-0 flex-[3]"}>
          <video
            ref={video}
            src={source}
            controls
            autoPlay
            playsInline
            onTimeUpdate={(event) => setNow(event.currentTarget.currentTime)}
            className={`rounded-lg bg-black ${
              portrait ? "aspect-[9/16] h-[52dvh] md:h-[82dvh]" : "aspect-video w-full"
            } max-w-full`}
          />
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-3 lg:min-w-[20rem]">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold">Your notes</h2>
            <Button variant="secondary" type="button" onClick={() => dialog.current?.close()}>
              <X className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
              Close
            </Button>
          </div>

          {review ? (
            <>
              <ExecLine review={review} busy={busy} onRun={() => void run(() => runExecNoteAction(episodeId))} />
              {review.edit ? (
                <details className="text-sm text-muted">
                  <summary className="focus-ring cursor-pointer rounded">
                    Edited from {timecode(review.edit.sourceSeconds)} down to {timecode(review.edit.seconds)}
                  </summary>
                  <p className="mt-1">{review.edit.summary}</p>
                </details>
              ) : null}
              <form
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void add();
                }}
              >
                <textarea
                  value={draft}
                  onChange={(event) => onDraft(event.target.value)}
                  onFocus={() => video.current?.pause()}
                  rows={2}
                  maxLength={1000}
                  aria-label={`Note at ${timecode(now)}`}
                  placeholder="Pause where something is wrong and say what to change"
                  className={FIELD}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={target}
                    onChange={(event) => setTarget(event.target.value as NoteTarget | "auto")}
                    aria-label="What this note changes"
                    className={`${FIELD} !w-auto`}
                  >
                    <option value="auto">Let the Studio decide</option>
                    {TARGETS.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <Button type="submit" variant="secondary" disabled={busy || !draft.trim()}>
                    Add note at {timecode(now)}
                  </Button>
                </div>
              </form>

              {open.length ? (
                <ul className="space-y-2">{open.map(row)}</ul>
              ) : (
                <p className="text-sm text-muted">No open notes.</p>
              )}
              {closed.length ? (
                <details className="text-sm">
                  <summary className="focus-ring cursor-pointer rounded text-muted">
                    Fixed or ignored ({closed.length})
                  </summary>
                  <ul className="mt-2 space-y-2">{closed.map(row)}</ul>
                </details>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-muted">Notes need a database update before they can be used.</p>
          )}

          {error || redo?.problems.length ? (
            <ul role="alert" className="space-y-1 text-sm text-red-300">
              {[...(error ? [error] : []), ...(redo?.problems ?? [])].map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          ) : null}

          <div className="mt-auto space-y-2 border-t border-border pt-3">
            {redo && !making ? (
              <p className="text-sm text-muted">
                {adWords(redoText(redo), ad)}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {redo && !making ? (
                <>
                  <Button
                    type="button"
                    disabled={busy || redo.problems.length > 0}
                    onClick={() =>
                      void run(() => redoFromNotesAction({ episodeId, approved: redo.cost })).then((ok) => {
                        if (ok) dialog.current?.close();
                      })
                    }
                  >
                    Redo from notes · {show(redo.cost)}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      dialog.current?.close();
                      onAskCopilot();
                    }}
                  >
                    Ask co-pilot to redo
                  </Button>
                </>
              ) : null}
              <a href={film.downloadUrl} className="focus-ring studio-btn studio-btn-secondary">
                <Download className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
                {adWords("Download episode", ad)}
              </a>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}

function redoText(redo: NonNullable<ReviewStatus["redo"]>): string {
  const parts = [
    ...(redo.shots.length ? [`remakes ${redo.shots.join(", ")}`] : []),
    ...(redo.edit ? ["edits the episode again from the newest clips"] : []),
    ...(redo.music ? ["makes music to fit"] : []),
    ...(redo.volume ? [`turns the music ${redo.volume === "quieter" ? "down" : "up"}`] : []),
  ];
  if (!parts.length) return "";
  const last = parts.pop()!;
  return `This ${parts.length ? `${parts.join(", ")} and ` : ""}${last}.`;
}

function ExecLine({ review, busy, onRun }: { review: ReviewStatus; busy: boolean; onRun: () => void }) {
  const { show } = usePrice();
  const found = review.notes.filter((note) => note.author === "exec" && note.status === "open").length;
  if (review.exec === "checking") {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted">
        <Loader2 className={`${ICON_SM} animate-spin`} aria-hidden />
        Exec note is checking this version. You can add your notes now.
      </p>
    );
  }
  if (review.exec === "done") {
    return (
      <p className="text-sm text-muted">
        {review.musicCutDb >= 1 ? "The music was too loud under the voices, so it was turned down. " : ""}
        {found
          ? `Exec note found ${found} thing${found === 1 ? "" : "s"}. Ignore any you disagree with.`
          : "Exec note has no open notes on this version."}
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
      <span>{review.exec === "none" ? "Exec note hasn't checked this version." : "Exec note stopped before it finished. You can run it again."}</span>
      <Button type="button" variant="secondary" disabled={busy} onClick={onRun}>
        Run Exec note · {show(review.execCost)}
      </Button>
    </div>
  );
}

function NoteRow({
  note,
  busy,
  onJump,
  onChange,
}: {
  note: NoteView;
  busy: boolean;
  onJump: () => void;
  onChange: (change: { body: string; target: NoteTarget } | "dismiss" | "reopen" | "delete") => Promise<boolean>;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [target, setTarget] = useState(note.target);
  const link = "focus-ring rounded text-muted underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50";
  const effect =
    note.status === "redoing"
      ? "Being redone"
      : note.status === "redone"
        ? "Redone"
        : note.status === "dismissed"
          ? "Ignored"
          : note.target === "music"
            ? "New music"
            : note.target === "quieter"
              ? "Music down"
              : note.target === "louder"
                ? "Music up"
                : note.target === "edit"
                  ? "Fix the edit"
                  : note.target === "none"
                    ? "Reminder"
                    : note.shot;
  return (
    <li className="rounded-lg border border-border p-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
        <button
          type="button"
          onClick={onJump}
          aria-label={`Go to ${timecode(note.at)}`}
          className="focus-ring rounded font-semibold tabular-nums text-foreground underline underline-offset-2"
        >
          {timecode(note.at)}
        </button>
        <span>
          {note.number}. {note.author === "exec" ? "Exec note" : "You"}
          {note.topic ? ` · ${TOPICS[note.topic]}` : ""}
        </span>
        {effect ? <span>· {effect}</span> : null}
      </div>
      {editing === null ? (
        <>
          <p className="mt-1 whitespace-pre-wrap break-words">{note.body}</p>
          {note.fix ? <p className="mt-1 break-words text-muted">Fix: {note.fix}</p> : null}
        </>
      ) : (
        <>
          <textarea
            value={editing}
            onChange={(event) => setEditing(event.target.value)}
            rows={3}
            maxLength={1000}
            autoFocus
            aria-label={`Edit note ${note.number}`}
            className={`${FIELD} mt-1`}
          />
          <select
            value={target}
            onChange={(event) => setTarget(event.target.value as NoteTarget)}
            aria-label={`What note ${note.number} changes`}
            className={`${FIELD} mt-1`}
          >
            {TARGETS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </>
      )}
      {note.status === "redoing" ? null : (
        <div className="mt-1 flex gap-3 text-xs">
          {editing !== null ? (
            <>
              <button
                type="button"
                disabled={busy || !editing.trim()}
                className={link}
                onClick={() =>
                  void onChange({ body: editing, target }).then((ok) => {
                    if (ok) setEditing(null);
                  })
                }
              >
                Save
              </button>
              <button type="button" className={link} onClick={() => setEditing(null)}>
                Cancel
              </button>
            </>
          ) : note.status === "open" ? (
            <>
              <button type="button" disabled={busy} className={link} onClick={() => {
                  setTarget(note.target);
                  setEditing(note.body);
                }}>
                Edit
              </button>
              <button
                type="button"
                disabled={busy}
                className={link}
                onClick={() => void onChange(note.author === "exec" ? "dismiss" : "delete")}
              >
                {note.author === "exec" ? "Ignore" : "Delete"}
              </button>
            </>
          ) : (
            <button type="button" disabled={busy} className={link} onClick={() => void onChange("reopen")}>
              {note.status === "redone" ? "Not fixed, open again" : "Open again"}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
