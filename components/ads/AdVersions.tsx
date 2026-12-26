"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Download, Loader2 } from "lucide-react";
import { makeAdAction, makeAdPicturesAction, pickAdVersionAction } from "@/app/(app)/ads/actions";
import { usePrice } from "@/components/credits/PriceProvider";
import { Button } from "@/components/ui/Button";
import { ICON_SM, ICON_STROKE } from "@/components/ui/icon";
import { VERSION_NAMES } from "@/lib/ads/settings";
import { adWords, nextStep, type MakeStatus, type NextStep } from "@/lib/episode-runs/status";

export type AdView = {
  id: string;
  seconds: number;
  film: boolean;
  picked: string | null;
  versions: Array<{ episodeId: string; title: string; angle: string }>;
};

const WAITING: NextStep[] = ["making", "joining", "pictures-busy", "noting"];

/** Both versions side by side: one button makes them, then one is chosen. */
export function AdVersions({ ad, initialStatuses = [] }: { ad: AdView; initialStatuses?: Array<MakeStatus | null> }) {
  const router = useRouter();
  const { show } = usePrice();
  const [statuses, setStatuses] = useState<Array<MakeStatus | null>>(initialStatuses);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [startedPictures, setStartedPictures] = useState(false);
  const seen = useRef("");
  const ids = ad.versions.map((version) => version.episodeId).join();

  const load = useCallback(async () => {
    try {
      const next = await Promise.all(
        ids.split(",").map(async (id) => {
          const response = await fetch(`/api/episode/${id}/make`, { cache: "no-store" });
          const body = await response.json();
          if (!response.ok) throw new Error(body.error);
          return body as MakeStatus;
        }),
      );
      setStatuses(next);
      setLoadError(null);
    } catch (failure) {
      setLoadError(failure instanceof Error ? failure.message : "Could not load this ad.");
    }
  }, [ids]);

  const steps = ad.versions.map((_, index) => (statuses[index] ? nextStep(statuses[index]) : null));
  const waiting = steps.some((step) => step && WAITING.includes(step)) || (startedPictures && steps.includes("pictures"));

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    // Never stops: a redo can be started from a version's own page.
    const timer = window.setInterval(() => void load(), waiting ? 8000 : 20_000);
    return () => window.clearInterval(timer);
  }, [waiting, load]);

  // The cast pictures come from the server, so ask again when one is finished.
  const pictures = statuses.map((status) => status?.pictures.items.map((item) => `${item.name}${item.busy}`).join()).join("|");
  useEffect(() => {
    if (seen.current && seen.current !== pictures) router.refresh();
    seen.current = pictures;
  }, [pictures, router]);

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

  const loaded = statuses.length === ad.versions.length && statuses.every(Boolean);
  const missing = steps.some((step) => step === "pictures" || step === "pictures-busy");
  const ready = ad.versions.flatMap((version, index) =>
    steps[index] === "make" ? [{ ...version, name: VERSION_NAMES[index], status: statuses[index]! }] : [],
  );
  const total = ready.reduce((sum, item) => sum + item.status.cost, 0);
  const remakes = ready.reduce((sum, item) => sum + item.status.remakeCost, 0);
  const blocked = ready.flatMap((item) => item.status.problems.map((p) => `Version ${item.name}, ${p.title}: ${p.reason}`));
  const failed = [...new Set(statuses.flatMap((status) => status?.pictures.items.flatMap((p) => (p.failed ? [`${p.name}: ${p.failed}`] : [])) ?? []))];
  const names = [...new Set(statuses.flatMap((status) => status?.pictures.items.map((item) => item.name) ?? []))];
  const picturesCost = statuses.reduce((sum, status) => sum + (status?.pictures.cost ?? 0), 0);
  const allDone = steps.every((step) => step === "done" || step === "noting");
  // Nothing is offered until both versions have their pictures, so one price covers both.
  const canMake = loaded && !missing && ready.length > 0;

  let title = "Checking what's next…";
  let text = "";
  if (loaded && missing) {
    title = waiting ? "Making the cast and place pictures" : "Some pictures are still needed";
    text = waiting ? "This takes a few minutes. You can close this page." : `Still needed: ${names.join(", ")}.`;
  } else if (canMake) {
    title = ready.length > 1 ? "Step 2 of 3: check the cast, then make both versions" : `Version ${ready[0].name} is ready to make`;
    text = "The Studio films every shot, checks it, edits the best moments, and adds music and your end card.";
  } else if (loaded && allDone) {
    title = ad.picked ? "You picked your version" : "Step 3 of 3: watch both and pick one";
    text = "To change something, open a version and type notes on the video.";
  } else if (loaded) {
    title = waiting ? "Making your ads" : "One version needs you";
    text = waiting ? "You can close this page. Both versions keep going by themselves." : "Open the version below to continue.";
  }
  const stale = statuses.some((status) => status?.version && process.env.STUDIO_VERSION && status.version !== process.env.STUDIO_VERSION);
  const problems = [...(error ? [error] : []), ...(loadError ? [loadError] : []), ...(canMake ? blocked : []), ...(missing && !waiting ? failed : [])];

  return (
    <div className="space-y-6">
      <section aria-label="Next step" className="rounded-xl border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-[14rem] flex-1" aria-live="polite">
            <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
              {waiting || !loaded ? <Loader2 className={`${ICON_SM} animate-spin`} aria-hidden /> : null}
              {title}
            </h2>
            {text ? <p className="text-sm text-muted">{text}</p> : null}
            {canMake && remakes > 0 ? (
              <p className="text-sm text-muted">Up to {show(remakes)} more, only if a clip fails its check and is made again.</p>
            ) : null}
            {canMake && ready.some((item) => item.status.freeRemakes) ? (
              <p className="text-sm text-muted">If a clip fails our quality check, we make it again for free.</p>
            ) : null}
          </div>
          {loaded && missing && !waiting ? (
            <Button
              type="button"
              disabled={busy}
              onClick={() => {
                setStartedPictures(true);
                void run(() => makeAdPicturesAction(ad.id)).then(() => window.setTimeout(() => setStartedPictures(false), 60_000));
              }}
            >
              Make pictures · up to {show(picturesCost)}
            </Button>
          ) : null}
          {canMake ? (
            <Button
              type="button"
              disabled={busy || blocked.length > 0}
              onClick={() =>
                void run(() =>
                  makeAdAction({
                    adId: ad.id,
                    versions: ready.map(({ episodeId, status }) => ({
                      episodeId,
                      approved: status.cost,
                      approvedRemake: status.remakeCost,
                    })),
                  }),
                )
              }
            >
              {busy ? "Starting…" : `Make ${ready.length > 1 ? "both versions" : `version ${ready[0].name}`} · ${show(total)}`}
            </Button>
          ) : null}
        </div>
        {stale ? (
          <p role="status" className="mt-2 text-sm text-amber-200">
            The Studio was updated while this page was open. Refresh it before you make anything.
          </p>
        ) : null}
        {problems.length ? (
          <ul role="alert" className="mt-2 space-y-1 text-sm text-red-300">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        ) : null}
      </section>

      <div className="grid items-start gap-5 md:grid-cols-2">
        {ad.versions.map((version, index) => {
          const status = statuses[index] ?? null;
          const picked = ad.picked === version.episodeId;
          const film = status?.film;
          const message = status?.run?.message ?? status?.joinError ?? film?.note;
          return (
            <section
              key={version.episodeId}
              aria-label={`Version ${VERSION_NAMES[index]}`}
              className={`space-y-3 rounded-xl border bg-surface p-4 ${picked ? "border-foreground" : "border-border"}`}
            >
              <header>
                <h2 className="text-lg font-semibold text-foreground">{version.title}</h2>
                <p className="mt-1 text-sm text-muted">{version.angle}</p>
              </header>
              {film ? (
                <Player key={film.id} url={film.watchUrl} label={version.title} wide={ad.film} />
              ) : (
                <div
                  className={`mx-auto flex items-center justify-center rounded-lg border border-border bg-surface-elevated p-4 text-center text-sm text-muted ${ad.film ? "aspect-video w-full" : "aspect-[9/16] w-full max-w-64"}`}
                >
                  {status ? progress(status, steps[index]!) : "Loading…"}
                </div>
              )}
              {film && steps[index] !== "done" ? (
                <p className="text-sm text-muted">{progress(status!, steps[index]!)}</p>
              ) : null}
              {message ? <p className="text-sm text-amber-200">{adWords(message, true)}</p> : null}
              <div className="flex flex-wrap gap-2">
                {film ? (
                  <>
                    <Button
                      type="button"
                      variant={picked ? "secondary" : "primary"}
                      disabled={busy}
                      aria-pressed={picked}
                      onClick={() => void run(() => pickAdVersionAction(ad.id, version.episodeId))}
                    >
                      {picked ? <Check className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden /> : null}
                      {picked ? "Your pick" : "Pick this one"}
                    </Button>
                    <a href={film.downloadUrl} className="focus-ring studio-btn studio-btn-secondary">
                      <Download className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
                      Download
                    </a>
                  </>
                ) : null}
                <Link href={`/series/${ad.id}/episodes/${version.episodeId}`} className="focus-ring studio-btn studio-btn-ghost">
                  {film ? "Open to edit" : "See the shots"}
                </Link>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function progress(status: MakeStatus, step: NextStep): string {
  if (step === "making") return `Filming: ${status.finished} of ${status.shots} clips ready`;
  if (step === "joining") {
    if (status.finishing === "sound") return "Adding music and room sound";
    if (status.finishing === "mixing") return "Mixing the final ad";
    return status.finishing === "edit" ? "Editing the best moments" : "Joining the clips";
  }
  if (step === "noting") return "Ready to watch. Exec note is checking it for faults.";
  if (step === "update") return "This version has newer clips. Open it to update the ad.";
  if (step === "pictures" || step === "pictures-busy") return "Waiting for its pictures";
  if (step === "empty") return "This version has no shots.";
  return `${status.shots} shots, ready to film`;
}

/** Links are renewed while the page is open. Keep the first, so playback isn't interrupted. */
function Player({ url, label, wide }: { url: string; label: string; wide: boolean }) {
  const [source] = useState(url);
  return (
    <video
      src={source}
      controls
      playsInline
      preload="metadata"
      aria-label={label}
      className={`mx-auto rounded-lg bg-black ${wide ? "aspect-video w-full" : "aspect-[9/16] max-h-[70dvh]"}`}
    />
  );
}
