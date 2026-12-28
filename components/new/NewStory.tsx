"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Loader2, Trash2 } from "lucide-react";
import {
  approvePlanAction,
  checkStoryAction,
  chooseApproachAction,
  comparePlansAction,
  readStoryAction,
  rewritePlanAction,
  testPlanAction,
  writePlanAction,
  writeStoryAction,
} from "@/app/(app)/new/actions";
import { Button } from "@/components/ui/Button";
import { ICON_SM, ICON_STROKE } from "@/components/ui/icon";
import { usePrice } from "@/components/credits/PriceProvider";
import {
  clearDraft,
  EMPTY_DRAFT,
  readDraft,
  saveDraft,
  takeStart,
  type Draft,
} from "@/lib/episode-plan/draft";
import {
  MAX_SHOT_SECONDS,
  MIN_SHOT_SECONDS,
  newOnes,
  planCost,
  planSeconds,
  type Beat,
  type EpisodePlan,
} from "@/lib/episode-plan/plan";
import { writingPrice } from "@/lib/episode-plan/screenplay";
import { MAX_SYNOPSIS, type SeriesBible } from "@/lib/episode-plan/series";
import { canWrite, StoryFields } from "@/components/new/StoryFields";
import { isBetter, MAX_REWRITES, openProblems, passes, type ScriptTest } from "@/lib/writer/screen";
import { SeasonStoryView } from "@/components/writer/SeasonStoryView";

export type StoryShow = {
  id: string;
  title: string;
  film: boolean;
  people: string[];
  places: string[];
  bible: SeriesBible;
  /** Length of the show's saved screenplay, for the price. */
  scriptChars: number;
};

type Step = "story" | "readers" | "choosing" | "writing" | "testing" | "rewriting";
const field = "studio-input";
const BEAT_LABELS: Record<Beat, string> = {
  hook: "Opening",
  rising: "Tension rises",
  turn: "Turn",
  cliffhanger: "Ending",
};

/** A new series, or a new episode when `show` is given. */
export function NewStory({
  show,
  idea,
  price,
  initialDraft = null,
}: {
  show: StoryShow | null;
  /** The planned story for this episode, from the show's outline. */
  idea: string;
  price: { videoPerSecond: number; perPicture: number; perAngle: number };
  initialDraft?: Draft | null;
}) {
  const router = useRouter();
  const showId = show?.id ?? null;
  const { unit, fromUsd } = usePrice();
  const [draft, setDraft] = useState<Draft>(initialDraft ?? { ...EMPTY_DRAFT, source: idea });
  const [busy, setBusy] = useState<Step | "saving" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const saved = initialDraft ? null : readDraft(showId);
    // A finished plan was paid for, so it always comes back. Otherwise the outline's idea wins.
    const next = saved && (saved.plan || !idea) ? saved : null;
    if (next) setDraft(next);
    setLoaded(true);
    if (takeStart() && next && !next.plan) void write(next);
    // Only on first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (loaded) saveDraft(showId, draft);
  }, [draft, loaded, showId]);

  const known = { people: show?.people ?? [], places: show?.places ?? [] };
  const { plan } = draft;
  const change = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const changePlan = (patch: Partial<EpisodePlan>) =>
    setDraft((current) => ({ ...current, plan: current.plan && { ...current.plan, ...patch } }));
  const replace = <T,>(items: T[], index: number, patch: Partial<T>) =>
    items.map((item, i) => (i === index ? { ...item, ...patch } : item));

  const requestFor = (from: Draft) => ({
    seriesId: showId,
    film: show?.film ?? from.film,
    anime: from.anime,
    source: from.source,
    title: from.showTitle.trim(),
    script: from.script?.text ?? "",
    story: from.story,
  });

  /** Tested on a stranger, rewritten, tested again. The better version is always the one kept, and it is kept even if a step fails. */
  async function check(from: Draft, current: EpisodePlan) {
    const request = requestFor(from);
    const failed = (result: object, fallback: string) =>
      setError("error" in result && typeof result.error === "string" ? result.error : fallback);
    try {
      setBusy("testing");
      const first = await testPlanAction({ ...request, plan: current });
      if (!("test" in first)) {
        failed(first, "The story check could not run.");
        setBusy(null);
        return;
      }
      let best = { plan: current, test: first.test, fixes: [] as string[] };
      change({ test: best.test, fixes: [] });
      for (let round = 0; round < MAX_REWRITES && !passes(best.test); round += 1) {
        setBusy("rewriting");
        const rewritten = await rewritePlanAction({ ...request, approach: from.approach, plan: best.plan, test: best.test });
        if (!("plan" in rewritten)) {
          failed(rewritten, "The rewrite did not finish. Your script is saved.");
          break;
        }
        setBusy("testing");
        const again = await testPlanAction({ ...request, plan: rewritten.plan });
        if (!("test" in again)) {
          failed(again, "The rewrite could not be tested, so the earlier script was kept.");
          break;
        }
        const seen = passes(again.test) ? null : await comparePlansAction({ ...request, plan: best.plan, other: rewritten.plan }).catch(() => null);
        if (!isBetter(again.test, best.test, seen && "better" in seen ? seen.better === "other" : null)) break;
        best = { plan: rewritten.plan, test: again.test, fixes: [...best.fixes, ...rewritten.fixes] };
        change(best);
      }
    } catch {
      setError("The connection dropped during the story check. Your script is saved.");
    }
    setBusy(null);
  }

  /** The season story comes first, once per show. It is kept as soon as it exists, because it was paid for. */
  async function writeStory(from: Draft): Promise<Draft | null> {
    const request = requestFor(from);
    setBusy("story");
    const chosen = await chooseApproachAction({ ...request, for: "season" });
    if (!("approach" in chosen)) {
      setError(chosen.error || "The story could not be written.");
      return null;
    }
    const written = await writeStoryAction({ ...request, approach: chosen.approach });
    if (!("story" in written) || !written.story) {
      setError(("error" in written && written.error) || "The story could not be written.");
      return null;
    }
    let next: Draft = { ...from, story: written.story, readerNotes: null };
    change({ story: next.story, readerNotes: null });
    setBusy("readers");
    // A failed check still leaves a story to write from.
    const read = await readStoryAction({ ...request, story: next.story }).catch(() => null);
    if (read && "problems" in read) {
      const checked = read.problems.length
        ? await checkStoryAction({ ...request, story: next.story, notes: "", problems: read.problems }).catch(() => null)
        : { story: next.story, notes: [] };
      if (checked && "story" in checked && checked.story) {
        next = { ...next, story: checked.story, readerNotes: checked.notes };
        change({ story: next.story, readerNotes: next.readerNotes });
      } else {
        // The problems are still there, so say so instead of hiding them.
        next = { ...next, readerNotes: read.problems.map((problem) => ({ reader: "logic" as const, problem, fix: "Not fixed yet." })) };
        change({ readerNotes: next.readerNotes });
      }
    }
    return next;
  }

  async function write(start: Draft) {
    let from = start;
    setBusy("choosing");
    setError(null);
    try {
      if (!from.story && !show?.bible.story) {
        const next = await writeStory(from);
        if (!next) {
          setBusy(null);
          return;
        }
        from = next;
        setBusy("choosing");
      }
      const chosen = await chooseApproachAction({ ...requestFor(from), for: "episode" });
      if (!("approach" in chosen)) {
        setError(chosen.error || "The script could not be written.");
        setBusy(null);
        return;
      }
      from = { ...from, approach: chosen.approach };
      setBusy("writing");
      const result = await writePlanAction({ ...requestFor(from), approach: chosen.approach });
      if ("plan" in result && result.plan) {
        change({
          approach: chosen.approach,
          plan: result.plan,
          test: null,
          fixes: null,
          showTitle: from.showTitle.trim() || result.plan.showTitle || result.plan.title,
        });
        // The second version is a bonus. If any of it fails, the first one is already safe.
        if (chosen.second) {
          const other = await writePlanAction({ ...requestFor(from), approach: chosen.second }).catch(() => null);
          if (other && "plan" in other && other.plan) {
            const seen = await comparePlansAction({ ...requestFor(from), plan: result.plan, other: other.plan }).catch(() => null);
            if (seen && "better" in seen && seen.better === "other") {
              from = { ...from, approach: chosen.second };
              change({ approach: chosen.second, plan: other.plan });
              await check(from, other.plan);
              return;
            }
          }
        }
        await check(from, result.plan);
        return;
      }
      setError(("error" in result && result.error) || "The script could not be written.");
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
        seriesId: showId,
        showTitle: draft.showTitle,
        film: draft.film,
        anime: draft.anime,
        script: draft.script && { name: draft.script.name, text: draft.script.text },
        story: draft.story,
        plan,
      });
      if ("url" in result && result.url) {
        clearDraft(showId);
        setLoaded(false);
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

  if (busy && busy !== "saving") return <Writing step={busy} withStory={!show?.bible.story} />;

  if (!plan) {
    return (
      <form
        className="mx-auto max-w-2xl space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          void write(draft);
        }}
      >
        <header>
          <h1 className="font-display text-3xl tracking-tight text-foreground">
            {show ? `New episode of ${show.title}` : "Make a new series"}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {show
              ? show.scriptChars
                ? "Written from your screenplay. The cast, look and music stay the same."
                : "Say what happens. The cast, look and music stay the same."
              : "Tell your idea, paste a script or upload a screenplay. The Studio keeps your story and writes it like a film, told in short episodes."}
          </p>
        </header>
        {show ? (
          <Field label="What happens">
            <textarea
              className={`${field} !min-h-56 resize-y`}
              value={draft.source}
              placeholder="Example: Sara finds her sister's ring in her husband's car the night before the wedding."
              onChange={(event) => change({ source: event.target.value })}
            />
          </Field>
        ) : (
          <>
            <StoryFields
              value={draft}
              // A different idea needs a different story.
              onChange={(patch) =>
                change("source" in patch || "script" in patch ? { ...patch, story: null, readerNotes: null } : patch)
              }
              tall
            />
            <Field label="Shape">
              <select
                className="studio-select"
                value={draft.film ? "film" : "series"}
                onChange={(event) => change({ film: event.target.value === "film" })}
              >
                <option value="series">Vertical series (9:16)</option>
                <option value="film">Wide film (16:9)</option>
              </select>
            </Field>
          </>
        )}
        {problem}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!canWrite(draft)}>
            {show ? "Write this episode" : "Build my series"}
          </Button>
          <p className="text-sm text-muted">{writingPrice(
              show ? show.scriptChars : (draft.script?.text.length ?? 0),
              unit,
              draft.story || show?.bible.story ? "script" : "all",
            )}</p>
        </div>
      </form>
    );
  }

  const cost = planCost(plan, known, price);
  const seconds = planSeconds(plan);
  const newCast = newOnes(plan.cast, known.people);
  const newPlaces = newOnes(plan.places, known.places);
  const story = draft.story ?? show?.bible.story ?? null;

  return (
    <div className="space-y-6 pb-24">
      <header>
        <p className="text-sm text-muted">
          {show ? `${show.title} · ` : ""}
          {(show ? show.bible.anime : draft.anime) ? "Anime · " : ""}Step 1 of 3: check the script and cast
        </p>
        {!show ? (
          <input
            aria-label="Series name"
            className="mt-1 w-full rounded bg-transparent font-display text-3xl tracking-tight text-foreground focus-ring"
            value={draft.showTitle}
            placeholder="Series name"
            maxLength={120}
            onChange={(event) => change({ showTitle: event.target.value })}
          />
        ) : null}
        <input
          aria-label="Episode title"
          className={`mt-1 w-full rounded bg-transparent text-foreground focus-ring ${show ? "font-display text-3xl tracking-tight" : "text-lg font-semibold"}`}
          value={plan.title}
          maxLength={120}
          onChange={(event) => changePlan({ title: event.target.value })}
        />
        {plan.logline ? <p className="mt-1 text-sm text-muted">{plan.logline}</p> : null}
        {!show ? (
          <label className="mt-3 block text-sm">
            <span className="mb-1 block font-medium text-foreground">Show synopsis, in one sentence</span>
            <textarea
              className={`${field} !min-h-20 resize-y`}
              value={plan.bible.synopsis ?? ""}
              maxLength={MAX_SYNOPSIS}
              onChange={(event) => changePlan({ bible: { ...plan.bible, synopsis: event.target.value } })}
            />
          </label>
        ) : null}
      </header>

      <StorySummary
        plan={plan}
        test={draft.test}
        fixes={draft.fixes}
        onCheck={() => {
          setError(null);
          void check(draft, plan);
        }}
      />

      {story ? (
        <details className="rounded-lg border border-border bg-surface p-4 text-sm">
          <summary className="focus-ring cursor-pointer rounded font-semibold text-foreground">The season story</summary>
          <div className="mt-3">
            <SeasonStoryView story={story} notes={draft.readerNotes} />
            <Link href={showId ? `/writer?series=${showId}` : "/writer"} className="focus-ring mt-4 inline-block rounded text-foreground underline">
              Change the story in ReelWalia Writer
            </Link>
          </div>
        </details>
      ) : null}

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
                  {person.wardrobe ? (
                    <p className="mt-1 text-xs text-muted">Wears: {person.wardrobe}</p>
                  ) : null}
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
              <p className="mb-2 text-xs text-muted">{BEAT_LABELS[shot.beat]}</p>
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

      {plan.bible.look ? (
        <details className="rounded-lg border border-border bg-surface p-4 text-sm">
          <summary className="focus-ring cursor-pointer rounded font-semibold text-foreground">
            Look, music and next episodes
          </summary>
          <div className="mt-3 grid gap-3">
            {(["look", "music", "sound"] as const).map((key) => (
              <Field key={key} label={{ look: "Look and colour", music: "Music", sound: "Sound" }[key]}>
                <textarea
                  className={`${field} !min-h-20 resize-y`}
                  value={plan.bible[key]}
                  onChange={(event) => changePlan({ bible: { ...plan.bible, [key]: event.target.value } })}
                />
              </Field>
            ))}
            {plan.bible.outline.length > 1 ? (
              <ol className="space-y-2" aria-label="Next episodes">
                {plan.bible.outline.slice(1).map((episode, index) => (
                  <li key={index}>
                    <span className="font-medium text-foreground">
                      {index + 2}. {episode.title}
                    </span>
                    <span className="block text-muted">{episode.logline}</span>
                  </li>
                ))}
              </ol>
            ) : null}
          </div>
        </details>
      ) : null}

      {problem}
      <footer className="sticky bottom-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-elevated p-4 pr-20 shadow-lg">
        <div className="text-sm">
          <p className="font-semibold text-foreground">Episode total: about {fromUsd(cost.total)}</p>
          <p className="text-muted">
            {cost.pictureCount
              ? `Now: ${fromUsd(cost.pictures)} for ${cost.pictureCount} pictures. `
              : "Now: free, the cast and places already exist. "}
            Clips, music and checks ({fromUsd(cost.video + cost.finish)}) need your OK on the next page.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={Boolean(busy)}
            onClick={() => {
              if (window.confirm("Go back and write it again? This script will be lost.")) {
                change({ plan: null, test: null, fixes: null });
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

function Writing({ step, withStory }: { step: Step; withStory: boolean }) {
  const steps: { key: Step; label: string }[] = [
    ...(withStory
      ? ([
          { key: "story", label: "Working out the people, the ending and how each episode leads to the next" },
          { key: "readers", label: "A separate reader is looking for anything that doesn't make sense" },
        ] as const)
      : []),
    { key: "choosing", label: "Trying four ways to tell this episode and picking the best two" },
    { key: "writing", label: "Writing both in full, then keeping the one a viewer would rather watch" },
    { key: "testing", label: "Testing it on a first-time viewer and reading every line aloud" },
    { key: "rewriting", label: "Rewriting what they didn't follow, then testing again" },
  ];
  const now = steps.findIndex((item) => item.key === step);
  return (
    <div className="mx-auto max-w-xl py-16" role="status">
      <h1 className="font-display text-3xl tracking-tight text-foreground">Building your story</h1>
      <p className="mt-1 text-sm text-muted">{withStory ? "Up to 30 minutes" : "Up to 20 minutes"}. Keep this page open.</p>
      <ol className="mt-6 space-y-3 text-sm">
        {steps.map((item, index) => {
          const active = item.key === step;
          const done = index < now;
          return (
            <li key={item.key} className={`flex items-center gap-3 ${active ? "text-foreground" : "text-muted"}`}>
              {active ? (
                <Loader2 className={`${ICON_SM} animate-spin`} aria-hidden />
              ) : done ? (
                <Check className={ICON_SM} strokeWidth={ICON_STROKE} aria-label="Done" />
              ) : (
                <span className="size-4" aria-hidden />
              )}
              {item.label}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function StorySummary({
  plan,
  test,
  fixes,
  onCheck,
}: {
  plan: EpisodePlan;
  test: ScriptTest | null;
  fixes: string[] | null;
  onCheck: () => void;
}) {
  const { unit } = usePrice();
  const { hook, cliffhanger, kept, changed } = plan.adaptation;
  const lists = [
    { title: "Kept from your idea", items: kept },
    { title: "Changed to make it stronger", items: changed },
    { title: "Rewritten after the test", items: fixes ?? [] },
  ].filter((list) => list.items.length);
  const open = test ? openProblems(test) : [];
  return (
    <section className="rounded-lg border border-border bg-surface p-4 text-sm">
      <dl className="space-y-2">
        {hook ? (
          <div>
            <dt className="text-muted">Opening</dt>
            <dd className="text-foreground">{hook}</dd>
          </div>
        ) : null}
        {cliffhanger ? (
          <div>
            <dt className="text-muted">Ending</dt>
            <dd className="text-foreground">{cliffhanger}</dd>
          </div>
        ) : null}
      </dl>
      {lists.length ? (
        <details className="mt-3">
          <summary className="focus-ring inline-block cursor-pointer rounded text-muted underline underline-offset-4 hover:text-foreground">
            What was kept and changed
          </summary>
          <div className="mt-2 space-y-3">
            {lists.map((list) => (
              <div key={list.title}>
                <p className="font-medium text-foreground">{list.title}</p>
                <ul className="list-disc pl-5 text-muted">
                  {list.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      ) : null}
      {test ? (
        <div className="mt-3 border-t border-border pt-3">
          <p className="font-medium text-foreground">
            {open.length ? "Still weak after the test" : "The AI viewer could follow it"}
          </p>
          {open.length ? (
            <ul className="list-disc pl-5 text-muted">
              {open.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : (
            <p className="text-muted">That is a check, not proof that people will like it. Read it yourself before you approve.</p>
          )}
        </div>
      ) : null}
      {fixes === null ? (
        <p className="mt-3 text-muted">
          The story check hasn&apos;t run.{" "}
          <button type="button" className="focus-ring rounded text-foreground underline" onClick={onCheck}>
            Run it
          </button>{" "}
          {writingPrice(0, unit, "test").split(". ")[0].replace("Writing usually", "Usually")}.
        </p>
      ) : null}
    </section>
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
