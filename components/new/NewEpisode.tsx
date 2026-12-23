"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2 } from "lucide-react";
import { approvePlanAction, writePlanAction } from "@/app/(app)/new/actions";
import { Button } from "@/components/ui/Button";
import { ICON_SM, ICON_STROKE } from "@/components/ui/icon";
import { formatUsd } from "@/lib/credits/format";
import {
  MAX_SHOT_SECONDS,
  MIN_SHOT_SECONDS,
  newOnes,
  planCost,
  planSeconds,
  type EpisodePlan,
} from "@/lib/episode-plan/plan";

type Show = { id: string; title: string; film: boolean; people: string[]; places: string[] };
type Draft = {
  showId: string;
  showTitle: string;
  film: boolean;
  source: string;
  plan: EpisodePlan | null;
};

const NEW_SHOW = "new";
/** The plan costs money to write, so it survives a refresh. */
const DRAFT_KEY = "reelwalia-new-episode";
const field = "studio-input";

export function NewEpisode({
  shows,
  initialShowId,
  price,
  initialPlan = null,
}: {
  shows: Show[];
  initialShowId: string;
  price: { videoPerSecond: number; perPicture: number };
  initialPlan?: EpisodePlan | null;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>({
    showId: initialShowId || NEW_SHOW,
    showTitle: "",
    film: false,
    source: "",
    plan: initialPlan,
  });
  const [busy, setBusy] = useState<"writing" | "saving" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "null") as Draft | null;
      const showExists = saved && (saved.showId === NEW_SHOW || shows.some((s) => s.id === saved.showId));
      if (saved && showExists && (saved.source || saved.plan)) setDraft(saved);
    } catch {
      // A damaged draft is ignored.
    }
    setLoaded(true);
    // Only on first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (loaded) sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  }, [draft, loaded]);

  const show = shows.find((item) => item.id === draft.showId) ?? null;
  const known = { people: show?.people ?? [], places: show?.places ?? [] };
  const { plan } = draft;
  const change = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const changePlan = (patch: Partial<EpisodePlan>) =>
    setDraft((current) => ({ ...current, plan: current.plan && { ...current.plan, ...patch } }));
  const replace = <T,>(items: T[], index: number, patch: Partial<T>) =>
    items.map((item, i) => (i === index ? { ...item, ...patch } : item));

  async function write() {
    setBusy("writing");
    setError(null);
    try {
      const result = await writePlanAction({
        seriesId: show?.id ?? null,
        film: show?.film ?? draft.film,
        source: draft.source,
      });
      if ("plan" in result && result.plan) change({ plan: result.plan });
      else setError(("error" in result && result.error) || "The plan could not be written.");
    } catch {
      setError("The connection dropped. Try again.");
    }
    setBusy(null);
  }

  async function approve() {
    setBusy("saving");
    setError(null);
    try {
      const result = await approvePlanAction({
        seriesId: show?.id ?? null,
        showTitle: draft.showTitle,
        film: draft.film,
        plan,
      });
      if ("url" in result && result.url) {
        sessionStorage.removeItem(DRAFT_KEY);
        router.push(result.url);
        return;
      }
      setError(("error" in result && result.error) || "The episode could not be saved.");
    } catch {
      setError("The connection dropped. Check Home before trying again; it may have been saved.");
    }
    setBusy(null);
  }

  const problem = error ? (
    <p role="alert" className="rounded-md border border-red-400/40 px-3 py-2 text-sm text-red-300">
      {error}
    </p>
  ) : null;

  if (!plan) {
    const ready = draft.source.trim().length >= 20 && (show || draft.showTitle.trim());
    return (
      <form
        className="mx-auto max-w-2xl space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          void write();
        }}
      >
        <h1 className="font-display text-3xl tracking-tight text-foreground">New episode</h1>
        <Field label="Show">
          <select
            className="studio-select"
            value={draft.showId}
            disabled={Boolean(busy)}
            onChange={(event) => change({ showId: event.target.value })}
          >
            {shows.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
            <option value={NEW_SHOW}>Start a new show</option>
          </select>
        </Field>
        {!show ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Show name">
              <input
                className={field}
                value={draft.showTitle}
                maxLength={120}
                disabled={Boolean(busy)}
                onChange={(event) => change({ showTitle: event.target.value })}
              />
            </Field>
            <Field label="Shape">
              <select
                className="studio-select"
                value={draft.film ? "film" : "series"}
                disabled={Boolean(busy)}
                onChange={(event) => change({ film: event.target.value === "film" })}
              >
                <option value="series">Vertical series (9:16)</option>
                <option value="film">Wide film (16:9)</option>
              </select>
            </Field>
          </div>
        ) : null}
        <Field label="Your idea or script">
          <textarea
            className={`${field} !min-h-56 resize-y`}
            value={draft.source}
            disabled={Boolean(busy)}
            placeholder="Example: Sara finds her sister's ring in her husband's car the night before the wedding."
            onChange={(event) => change({ source: event.target.value })}
          />
        </Field>
        {problem}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!ready || Boolean(busy)}>
            {busy ? <Loader2 className={`${ICON_SM} animate-spin`} aria-hidden /> : null}
            {busy ? "Writing the plan…" : "Write the plan"}
          </Button>
          <p className="text-sm text-muted">
            {busy ? "About a minute. Keep this page open." : "Usually about 10 to 25 cents."}
          </p>
        </div>
      </form>
    );
  }

  const cost = planCost(plan, known, price);
  const seconds = planSeconds(plan);
  const newCast = newOnes(plan.cast, known.people);
  const newPlaces = newOnes(plan.places, known.places);

  return (
    <div className="space-y-6 pb-24">
      <header>
        <p className="text-sm text-muted">{show?.title ?? draft.showTitle} · Step 1: script and cast</p>
        <input
          aria-label="Episode title"
          className="mt-1 w-full rounded bg-transparent font-display text-3xl tracking-tight text-foreground focus-ring"
          value={plan.title}
          maxLength={120}
          onChange={(event) => changePlan({ title: event.target.value })}
        />
        {plan.logline ? <p className="mt-1 text-sm text-muted">{plan.logline}</p> : null}
      </header>

      <section>
        <h2 className="mb-2 text-base font-semibold text-foreground">Cast and places</h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {plan.cast.map((person, index) => (
            <Entry key={`${index}-${person.name}`} name={person.name} isNew={newCast.includes(person)}>
              {newCast.includes(person) ? (
                <>
                  <textarea
                    aria-label={`What ${person.name} looks like`}
                    className={`${field} !min-h-24 resize-y`}
                    value={person.description}
                    placeholder="Age, face, hair, build"
                    onChange={(event) =>
                      changePlan({ cast: replace(plan.cast, index, { description: event.target.value }) })
                    }
                  />
                  {person.voice ? (
                    <p className="mt-1 text-xs text-muted">Voice: {person.voice}</p>
                  ) : null}
                </>
              ) : null}
            </Entry>
          ))}
          {plan.places.map((place, index) => (
            <Entry key={`${index}-${place.name}`} name={place.name} isNew={newPlaces.includes(place)}>
              {newPlaces.includes(place) ? (
                <textarea
                  aria-label={`What ${place.name} looks like`}
                  className={`${field} !min-h-24 resize-y`}
                  value={place.description}
                  placeholder="The place, light and colours"
                  onChange={(event) =>
                    changePlan({ places: replace(plan.places, index, { description: event.target.value }) })
                  }
                />
              ) : null}
            </Entry>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-2 text-base font-semibold text-foreground">
          Script: {plan.shots.length} shots, {seconds} seconds
        </h2>
        <ol className="space-y-3">
          {plan.shots.map((shot, index) => (
            <li key={index} className="rounded-lg border border-border bg-surface p-4">
              <div className="mb-2 flex items-center gap-2">
                <span className="text-sm text-muted">{index + 1}.</span>
                <input
                  aria-label={`Shot ${index + 1} title`}
                  className="min-w-0 flex-1 rounded bg-transparent text-sm font-medium text-foreground focus-ring"
                  value={shot.title}
                  onChange={(event) =>
                    changePlan({ shots: replace(plan.shots, index, { title: event.target.value }) })
                  }
                />
                <select
                  aria-label={`Shot ${index + 1} length`}
                  className="studio-select !w-24"
                  value={shot.seconds}
                  onChange={(event) =>
                    changePlan({
                      shots: replace(plan.shots, index, { seconds: Number(event.target.value) }),
                    })
                  }
                >
                  {Array.from(
                    { length: MAX_SHOT_SECONDS - MIN_SHOT_SECONDS + 1 },
                    (_, i) => i + MIN_SHOT_SECONDS,
                  ).map((value) => (
                    <option key={value} value={value}>
                      {value} sec
                    </option>
                  ))}
                </select>
                {plan.shots.length > 1 ? (
                  <button
                    type="button"
                    className="focus-ring studio-icon-btn"
                    aria-label={`Remove shot ${index + 1}`}
                    onClick={() => changePlan({ shots: plan.shots.filter((_, i) => i !== index) })}
                  >
                    <Trash2 className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
                  </button>
                ) : null}
              </div>
              <textarea
                aria-label={`Shot ${index + 1} script`}
                className={`${field} !min-h-32 resize-y`}
                value={shot.prompt}
                onChange={(event) =>
                  changePlan({ shots: replace(plan.shots, index, { prompt: event.target.value }) })
                }
              />
            </li>
          ))}
        </ol>
      </section>

      {problem}
      <footer className="sticky bottom-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-elevated p-4 pr-20 shadow-lg">
        <div className="text-sm">
          <p className="font-semibold text-foreground">Episode total: about {formatUsd(cost.total)}</p>
          <p className="text-muted">
            {cost.pictureCount
              ? `Now: ${formatUsd(cost.pictures)} for ${cost.pictureCount} pictures. `
              : "Now: free, the cast and places already exist. "}
            Clips ({formatUsd(cost.video)}) need your OK on the next page.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={Boolean(busy)}
            onClick={() => {
              if (window.confirm("Go back and write a new plan? This one will be lost.")) {
                change({ plan: null });
              }
            }}
          >
            Back
          </Button>
          <Button type="button" disabled={Boolean(busy)} onClick={() => void approve()}>
            {busy ? "Saving…" : "Approve script and cast"}
          </Button>
        </div>
      </footer>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-foreground">{label}</span>
      {children}
    </label>
  );
}

function Entry({ name, isNew, children }: { name: string; isNew: boolean; children: ReactNode }) {
  return (
    <li className="rounded-lg border border-border bg-surface p-3">
      <p className="mb-1 flex items-center justify-between text-sm font-medium text-foreground">
        {name}
        <span className="text-xs font-normal text-muted">{isNew ? "New" : "Already in this show"}</span>
      </p>
      {children}
    </li>
  );
}
