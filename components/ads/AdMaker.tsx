"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2, Upload, X } from "lucide-react";
import { approveAdAction, reviewAdAction, writeAdAction } from "@/app/(app)/ads/actions";
import { usePrice } from "@/components/credits/PriceProvider";
import { Button } from "@/components/ui/Button";
import { ICON_SM, ICON_STROKE } from "@/components/ui/icon";
import { clearAdDraft, EMPTY_AD, readAdDraft, saveAdDraft, type AdDraft } from "@/lib/ads/draft";
import { AD_BEAT_LABELS, adCost, adWritingPrice, canFit, fitSeconds, MIN_BRIEF_CHARS, type AdPlan } from "@/lib/ads/plan";
import { AD_LENGTHS, inkFor, VERSION_NAMES } from "@/lib/ads/settings";
import { shrinkPicture } from "@/lib/ads/shrink-picture";
import { newOnes, type EpisodePlan } from "@/lib/episode-plan/plan";
import { readPdf } from "@/lib/episode-plan/read-pdf";
import { MAX_SOURCE_CHARS } from "@/lib/episode-plan/screenplay";

type Price = Parameters<typeof adCost>[1];

/** A brief goes in, and two finished scripts come out for one approval. */
export function AdMaker({ price, initialDraft = null }: { price: Price; initialDraft?: AdDraft | null }) {
  const router = useRouter();
  const { unit, fromUsd } = usePrice();
  const [draft, setDraft] = useState<AdDraft>(initialDraft ?? EMPTY_AD);
  const [busy, setBusy] = useState<"writing" | "checking" | "saving" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [reading, setReading] = useState(false);
  const pdf = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const saved = initialDraft ? null : readAdDraft();
    if (saved) setDraft(saved);
    setLoaded(true);
  }, [initialDraft]);
  useEffect(() => {
    if (loaded) saveAdDraft(draft);
  }, [draft, loaded]);

  const change = (patch: Partial<AdDraft>) => setDraft((now) => ({ ...now, ...patch }));
  const { plan } = draft;
  const changePlan = (patch: Partial<AdPlan>) =>
    setDraft((now) => ({ ...now, plan: now.plan && { ...now.plan, ...patch } }));
  /** Both versions share their cast and places, so an edit goes to both. */
  const changeBoth = (edit: (version: EpisodePlan) => Partial<EpisodePlan>) =>
    plan && changePlan({ versions: plan.versions.map((v) => ({ ...v, ...edit(v) })) as AdPlan["versions"] });
  const changeVersion = (index: number, patch: Partial<EpisodePlan>) =>
    plan && changePlan({ versions: plan.versions.map((v, i) => (i === index ? { ...v, ...patch } : v)) as AdPlan["versions"] });
  const { brief, product, brand, contact, seconds, film, photo } = draft;
  const input = { brief, product, brand, contact, seconds, film, photo };

  async function check(current: AdPlan) {
    setBusy("checking");
    try {
      const result = await reviewAdAction({ ...input, plan: current });
      if ("plan" in result) change({ plan: result.plan, fixes: result.fixes });
      else setError(result.error || "The check could not run.");
    } catch {
      setError("The connection dropped during the check. Your scripts are saved.");
    }
    setBusy(null);
  }

  async function write() {
    setBusy("writing");
    setError(null);
    try {
      const result = await writeAdAction(input);
      if ("plan" in result) {
        change({ plan: { ...result.plan, contact: contact || result.plan.contact }, fixes: null });
        await check({ ...result.plan, contact: contact || result.plan.contact });
        return;
      }
      setError(result.error || "The ads could not be written.");
    } catch {
      setError("The connection dropped. Try again.");
    }
    setBusy(null);
  }

  async function approve() {
    setBusy("saving");
    setError(null);
    try {
      const result = await approveAdAction({ ...input, plan, logo: draft.logo, color: draft.color });
      if ("url" in result && result.url) {
        clearAdDraft();
        setLoaded(false);
        router.push(result.url);
        return;
      }
      setError(("error" in result && result.error) || "The ad could not be saved.");
    } catch {
      setError("The connection dropped. Check Ads before trying again; it may have been saved.");
    }
    setBusy(null);
  }

  async function pickPdf(file: File) {
    setReading(true);
    setError(null);
    try {
      const { text } = await readPdf(file);
      if (text.length > MAX_SOURCE_CHARS) throw new Error("This PDF is too long. Paste only the part about this ad.");
      change({ brief: [brief.trim(), text].filter(Boolean).join("\n\n").slice(0, MAX_SOURCE_CHARS) });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "This PDF could not be read.");
    }
    setReading(false);
  }

  const problem = error ? (
    <p role="alert" className="rounded-md border border-red-400/40 px-3 py-2 text-sm text-red-300">
      {error}
    </p>
  ) : null;

  if (busy === "writing" || busy === "checking") {
    return (
      <div className="mx-auto max-w-xl py-16" role="status">
        <h1 className="font-display text-3xl tracking-tight text-foreground">Writing your two ads</h1>
        <p className="mt-1 text-sm text-muted">Two or three minutes. Keep this page open.</p>
        <p className="mt-6 flex items-center gap-3 text-sm text-foreground">
          <Loader2 className={`${ICON_SM} animate-spin`} aria-hidden />
          {busy === "writing" ? "Finding two different ideas and writing both" : "Checking both against your brief"}
        </p>
      </div>
    );
  }

  if (!plan) {
    return (
      <form
        className="mx-auto max-w-2xl space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          void write();
        }}
      >
        <header>
          <h1 className="font-display text-3xl tracking-tight text-foreground">Make an ad</h1>
          <p className="mt-1 text-sm text-muted">
            Give the Studio a brief. It writes and films two different versions, and you pick the better one.
          </p>
        </header>
        <div className="space-y-2">
          <Field label="The brief">
            <textarea
              className="studio-input !min-h-48 resize-y"
              value={brief}
              maxLength={MAX_SOURCE_CHARS}
              placeholder="Who is it for, what should they feel, what must be said, and what should they do next?"
              onChange={(event) => change({ brief: event.target.value })}
            />
          </Field>
          <input
            ref={pdf}
            type="file"
            accept=".pdf,application/pdf"
            className="hidden"
            aria-label="Brief PDF"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void pickPdf(file);
            }}
          />
          <Button type="button" variant="secondary" disabled={reading} onClick={() => pdf.current?.click()}>
            <Upload className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
            {reading ? "Reading the PDF…" : "Add a brief from a PDF"}
          </Button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Product or service">
            <input className="studio-input" required value={product} maxLength={80} placeholder="Exactly as it should be said" onChange={(event) => change({ product: event.target.value })} />
          </Field>
          <Field label="Brand">
            <input className="studio-input" value={brand} maxLength={60} placeholder="If different from the product" onChange={(event) => change({ brand: event.target.value })} />
          </Field>
          <Field label="Length">
            <select className="studio-select" value={seconds} onChange={(event) => change({ seconds: Number(event.target.value) })}>
              {AD_LENGTHS.map((length) => (
                <option key={length} value={length}>
                  {length} seconds
                </option>
              ))}
            </select>
          </Field>
          <Field label="Shape">
            <select className="studio-select" value={film ? "wide" : "tall"} onChange={(event) => change({ film: event.target.value === "wide" })}>
              <option value="tall">Vertical, for phones (9:16)</option>
              <option value="wide">Wide, for TV and YouTube (16:9)</option>
            </select>
          </Field>
          <PictureField label="Product photo" hint="Recommended. Without it the product's look is made up." kind="photo" value={photo} onChange={(next) => change({ photo: next })} />
          <PictureField label="Logo" hint="For the end card." kind="logo" value={draft.logo} onChange={(logo) => change({ logo })} />
          <Field label="Website, phone or small print">
            <input className="studio-input" value={contact} maxLength={120} placeholder="Shown on the end card" onChange={(event) => change({ contact: event.target.value })} />
          </Field>
          <Field label="End card color">
            <input type="color" className="focus-ring h-10 w-full cursor-pointer rounded-lg border border-border bg-surface p-1" value={draft.color} onChange={(event) => change({ color: event.target.value })} />
          </Field>
        </div>
        {problem}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={brief.trim().length < MIN_BRIEF_CHARS || !product.trim() || reading}>
            Write two versions
          </Button>
          <p className="text-sm text-muted">{adWritingPrice(brief.length, unit)}</p>
        </div>
      </form>
    );
  }

  const cost = adCost(plan, price);
  const [a, b] = plan.versions;
  const people = [...a.cast, ...newOnes(b.cast, a.cast.map((person) => person.name))];
  const places = [...a.places, ...newOnes(b.places, a.places.map((place) => place.name))];
  const describe = (key: "cast" | "places", name: string, description: string) =>
    changeBoth((version) => ({
      [key]: version[key].map((item) => (item.name === name ? { ...item, description } : item)),
    }));

  return (
    <div className="space-y-6 pb-24">
      <header>
        <p className="text-sm text-muted">
          Step 1 of 3: check both scripts and the cast · {seconds} seconds, {film ? "wide" : "vertical"}
        </p>
        <input
          aria-label="Ad name"
          className="focus-ring mt-1 w-full rounded bg-transparent font-display text-3xl tracking-tight text-foreground"
          value={plan.title}
          maxLength={100}
          onChange={(event) => changePlan({ title: event.target.value })}
        />
      </header>

      {plan.check.length ? (
        <section className="rounded-lg border border-amber-200/40 p-4 text-sm">
          <h2 className="font-semibold text-foreground">Confirm before you approve</h2>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-muted">
            {plan.check.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {draft.fixes === null ? (
        <p className="text-sm text-muted">
          These scripts haven&apos;t been checked against your brief.{" "}
          <button
            type="button"
            className="focus-ring rounded text-foreground underline"
            onClick={() => {
              setError(null);
              void check(plan);
            }}
          >
            Check them
          </button>{" "}
          {unit === "usd" ? "(usually 10 to 30 cents)" : "(usually 2 to 5 credits)"}
        </p>
      ) : draft.fixes.length ? (
        <details className="text-sm text-muted">
          <summary className="focus-ring inline-block cursor-pointer rounded underline underline-offset-4 hover:text-foreground">
            {draft.fixes.length} {draft.fixes.length === 1 ? "thing was" : "things were"} fixed after checking your brief
          </summary>
          <ul className="mt-2 list-disc pl-5">
            {draft.fixes.map((fix) => (
              <li key={fix}>{fix}</li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="grid items-start gap-5 lg:grid-cols-2">
        {plan.versions.map((version, index) => (
          <section key={index} aria-label={`Version ${VERSION_NAMES[index]}`} className="space-y-3 rounded-xl border border-border bg-surface p-4">
            <header>
              <h2 className="text-lg font-semibold text-foreground">
                Version {VERSION_NAMES[index]}: {version.title}
              </h2>
              <p className="mt-1 text-sm text-muted">{version.logline}</p>
              <dl className="mt-3 space-y-1 text-sm">
                <div>
                  <dt className="inline text-muted">Opens on: </dt>
                  <dd className="inline text-foreground">{version.adaptation.hook}</dd>
                </div>
                <div>
                  <dt className="inline text-muted">Ends with: </dt>
                  <dd className="inline text-foreground">{version.adaptation.cliffhanger}</dd>
                </div>
              </dl>
            </header>
            <ol className="space-y-3">
              {version.shots.map((shot, at) => (
                <li key={at}>
                  <div className="mb-1 flex min-h-8 items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 font-medium text-foreground">
                      {at + 1}. {shot.title}
                    </span>
                    <span className="shrink-0 text-muted">
                      {AD_BEAT_LABELS[shot.beat]} · {shot.seconds} sec
                    </span>
                    {canFit(version.shots.length - 1, seconds) ? (
                      <button
                        type="button"
                        className="focus-ring studio-icon-btn"
                        aria-label={`Remove shot ${at + 1} from version ${VERSION_NAMES[index]}`}
                        onClick={() =>
                          changeVersion(index, { shots: fitSeconds(version.shots.filter((_, i) => i !== at), seconds) })
                        }
                      >
                        <Trash2 className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
                      </button>
                    ) : null}
                  </div>
                  <textarea
                    aria-label={`Version ${VERSION_NAMES[index]}, shot ${at + 1} script`}
                    className="studio-input !min-h-32 resize-y"
                    value={shot.prompt}
                    onChange={(event) =>
                      changeVersion(index, {
                        shots: version.shots.map((item, i) => (i === at ? { ...item, prompt: event.target.value } : item)),
                      })
                    }
                  />
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>

      <section>
        <h2 className="mb-2 text-base font-semibold text-foreground">Cast and places</h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {[
            ...people.map((item) => ({ ...item, key: "cast" as const, note: item.wardrobe })),
            ...places.map((item) => ({ ...item, key: "places" as const, note: "" })),
          ].map(({ key, name, description, note }) => (
            <li key={`${key}-${name}`} className="rounded-lg border border-border bg-surface p-3">
              <p className="mb-1 text-sm font-medium text-foreground">{name}</p>
              <textarea
                aria-label={`What ${name} looks like`}
                className="studio-input !min-h-24 resize-y"
                value={description}
                onChange={(event) => describe(key, name, event.target.value)}
              />
              {note ? <p className="mt-1 text-xs text-muted">Wears: {note}</p> : null}
            </li>
          ))}
        </ul>
      </section>

      <section className="grid gap-4 rounded-lg border border-border bg-surface p-4 sm:grid-cols-[auto_1fr]">
        <div
          aria-label="End card preview"
          className={`flex flex-col items-center justify-center gap-2 overflow-hidden rounded-lg p-3 text-center ${film ? "h-36 w-64" : "h-64 w-36"}`}
          style={{ backgroundColor: draft.color, color: inkFor(draft.color) }}
        >
          {draft.logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={draft.logo} alt="Logo" className="max-h-20 max-w-[60%] object-contain" />
          ) : (
            <span className="text-lg font-semibold">{brand || product}</span>
          )}
          <span className="text-sm">{plan.line}</span>
          <span className="text-xs opacity-80">{plan.contact}</span>
        </div>
        <div className="space-y-3">
          <div>
            <h2 className="text-base font-semibold text-foreground">End card</h2>
            <p className="text-sm text-muted">Closes both versions. Check the spelling: it can&apos;t be changed after you approve.</p>
          </div>
          <Field label="Slogan or offer">
            <input className="studio-input" value={plan.line} maxLength={90} onChange={(event) => changePlan({ line: event.target.value })} />
          </Field>
          <Field label="Website, phone or small print">
            <input className="studio-input" value={plan.contact} maxLength={120} onChange={(event) => changePlan({ contact: event.target.value })} />
          </Field>
        </div>
      </section>

      {problem}
      <footer className="sticky bottom-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-elevated p-4 pr-20 shadow-lg">
        <div className="text-sm">
          <p className="font-semibold text-foreground">Both versions: about {fromUsd(cost.total)}</p>
          <p className="text-muted">
            Now: {fromUsd(cost.pictures)} for {cost.pictureCount} cast and place pictures. Filming, music and checks ({fromUsd(cost.film)}) need your OK on the next page.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={Boolean(busy)}
            onClick={() => {
              if (window.confirm("Go back to the brief? Both scripts will be lost.")) change({ plan: null, fixes: null });
            }}
          >
            Back
          </Button>
          <Button type="button" disabled={Boolean(busy)} onClick={() => void approve()}>
            {busy ? "Saving…" : "Approve scripts and cast"}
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

function PictureField({
  label,
  hint,
  kind,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  kind: "photo" | "logo";
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File) {
    setError(null);
    try {
      onChange(await shrinkPicture(file, kind));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "This picture can't be used.");
    }
  }

  return (
    <div>
      <p className="mb-1 text-sm font-medium text-foreground">{label}</p>
      <input
        ref={picker}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        aria-label={label}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void pick(file);
        }}
      />
      {value ? (
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={value} alt={label} className="h-16 w-16 rounded-lg border border-border bg-surface-elevated object-contain" />
          <button type="button" className="focus-ring studio-icon-btn" aria-label={`Remove ${label.toLowerCase()}`} onClick={() => onChange(null)}>
            <X className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
          </button>
        </div>
      ) : (
        <Button type="button" variant="secondary" onClick={() => picker.current?.click()}>
          <Upload className={ICON_SM} strokeWidth={ICON_STROKE} aria-hidden />
          Choose a picture
        </Button>
      )}
      <p className={`mt-1 text-xs ${error ? "text-red-300" : "text-muted"}`} role={error ? "alert" : undefined}>
        {error ?? hint}
      </p>
    </div>
  );
}
