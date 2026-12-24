"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import type { ArtState } from "@/lib/artwork/make";
import { ART_USD, MAX_CAST, MAX_PLACES, TITLE_STYLES, type ArtKind, type TitleStyle } from "@/lib/artwork/rules";
import { usePrice } from "@/components/credits/PriceProvider";
import { usdToCredits } from "@/lib/credits/pricing";
import type { IngredientCardData } from "@/lib/production/types";

const SHAPE: Record<ArtKind, string> = { poster: "aspect-[2/3] w-full max-w-60", banner: "aspect-video w-full" };
const SHAPED = "focus-ring rounded-md border px-3 py-1.5 text-sm hover:bg-surface-elevated disabled:opacity-50";
const BUTTON = `${SHAPED} border-border`;

type Step = "poster" | "banner" | "title";
const WORKING: Record<Step, string> = {
  poster: "Making the poster. This can take a few minutes, so keep this page open.",
  banner: "Making the matching banner. This can take a few minutes, so keep this page open.",
  title: "Setting the title.",
};

/** The series poster and its matching banner, made from the cast and places. */
export function ArtworkPanel({
  seriesId,
  title,
  pictures,
}: {
  seriesId: string;
  title: string;
  pictures: IngredientCardData[];
}) {
  const router = useRouter();
  const { fromUsd } = usePrice();
  const people = pictures.filter((item) => item.kind === "character" && item.assetUrl);
  const places = pictures.filter((item) => item.kind === "location" && item.assetUrl);
  const [chosen, setChosen] = useState<string[]>(() => [
    ...people.slice(0, MAX_CAST).map((item) => item.id),
    ...places.slice(0, 1).map((item) => item.id),
  ]);
  const [style, setStyle] = useState<TitleStyle>("bold");
  const [words, setWords] = useState(title);
  const [ideas, setIdeas] = useState("");
  const [art, setArt] = useState<ArtState | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const response = await fetch(`/api/series/${seriesId}/artwork`);
    const answer = await response.json();
    if (!response.ok) throw new Error(answer.error);
    setArt(answer);
    if (answer.poster) setStyle(answer.poster.style);
    if (answer.poster?.title) setWords(answer.poster.title);
  }, [seriesId]);

  useEffect(() => {
    load().catch(() => setError("Could not load the poster. Refresh the page."));
  }, [load]);

  async function run(steps: Step[], nextStyle = style) {
    setError(null);
    try {
      for (const next of steps) {
        setStep(next);
        let response: Response;
        try {
          response = await fetch(`/api/series/${seriesId}/artwork`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ step: next, style: nextStyle, title: words, ideas, pictures: chosen }),
          });
        } catch {
          throw new Error("The connection dropped. The picture may still be finishing, so refresh in a few minutes before making another.");
        }
        const answer = await response.json().catch(() => ({ error: "The Studio did not answer in time. Refresh before trying again." }));
        if (!response.ok) throw new Error(answer.error ?? "Something went wrong.");
        setArt(answer);
      }
      router.refresh();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Something went wrong.");
      await load().catch(() => undefined);
    } finally {
      setStep(null);
    }
  }

  function toggle(item: IngredientCardData) {
    const same = item.kind === "character" ? people : places;
    const most = item.kind === "character" ? MAX_CAST : MAX_PLACES;
    setChosen((now) => {
      if (now.includes(item.id)) return now.filter((id) => id !== item.id);
      if (now.filter((id) => same.some((other) => other.id === id)).length >= most) return now;
      return [...now, item.id];
    });
  }

  const busy = step !== null;
  const wanted = words.replace(/\s+/g, " ").trim() || title;
  const titleChanged = (["poster", "banner"] as const).some((kind) => art?.[kind] && art[kind].title !== wanted);
  const lead = people.find((item) => item.id === chosen.find((id) => people.some((person) => person.id === id)));

  if (!people.length && !places.length) {
    return (
      <p className="rounded-lg border border-border bg-surface p-5 text-sm text-muted">
        Make a picture for at least one character or place first. The poster and banner are built from them.
      </p>
    );
  }

  const chips = (label: string, items: IngredientCardData[]) =>
    items.length ? (
      <fieldset disabled={busy}>
        <legend className="text-sm font-medium text-foreground">{label}</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {items.map((item) => {
            const on = chosen.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(item)}
                className={`focus-ring flex items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-sm disabled:opacity-50 ${on ? "border-accent text-foreground" : "border-border text-muted"}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={item.assetUrl!} alt="" className="size-7 rounded-full object-cover object-top" />
                {item.name}
              </button>
            );
          })}
        </div>
      </fieldset>
    ) : null;

  const preview = (kind: ArtKind, name: string) => {
    const picture = art?.[kind];
    return (
      <div>
        <h3 className="text-sm font-medium text-foreground">{name}</h3>
        <div className={`mt-2 overflow-hidden rounded-md border border-border bg-background ${SHAPE[kind]}`}>
          {picture?.url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={picture.url} alt={`${title} ${name.toLowerCase()}`} className="size-full object-cover" />
          ) : (
            <div className="flex size-full items-center justify-center p-4 text-center text-sm text-muted">
              {step === kind ? "Making it now" : "Not made yet"}
            </div>
          )}
        </div>
        {picture ? (
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {picture.download ? (
              <a href={picture.download} className="text-accent hover:underline">
                Download
              </a>
            ) : null}
            <a href={picture.plainDownload} className="text-muted hover:text-foreground hover:underline">
              Download without title
            </a>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <section className="space-y-6 rounded-lg border border-border bg-surface p-5">
      <div>
        <h2 className="font-display text-lg text-foreground">Poster and banner</h2>
        <p className="mt-1 text-sm text-muted">
          A tall poster and a matching wide banner, made from your cast and places. The title is the only text.
        </p>
      </div>

      <div className="grid items-start gap-6 sm:grid-cols-[15rem_1fr]">
        {preview("poster", "Poster")}
        {preview("banner", "Banner")}
      </div>

      {art?.bannerIsOld && !busy ? (
        <p className="text-sm text-foreground">The poster is newer than the banner. Make the banner again so they match.</p>
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        <label className="block w-full max-w-sm text-sm font-medium text-foreground">
          Title on the pictures
          <input
            value={words}
            onChange={(event) => setWords(event.target.value)}
            disabled={busy}
            maxLength={120}
            placeholder={title}
            className="focus-ring mt-2 w-full rounded-md border border-border bg-background px-3 py-2 text-sm font-normal text-foreground placeholder:text-muted"
          />
        </label>
        {titleChanged && !busy ? (
          <button type="button" className={BUTTON} onClick={() => run(["title"])}>
            Update title · free
          </button>
        ) : null}
      </div>

      <fieldset disabled={busy}>
        <legend className="text-sm font-medium text-foreground">Title style</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {TITLE_STYLES.map((item) => (
            <button
              key={item.value}
              type="button"
              aria-pressed={style === item.value}
              onClick={() => {
                if (item.value === style) return;
                setStyle(item.value);
                if (art?.poster) void run(["title"], item.value);
              }}
              className={`${SHAPED} ${style === item.value ? "border-accent text-foreground" : "border-border text-muted"}`}
            >
              {item.label}
            </button>
          ))}
        </div>
        {art?.poster ? <p className="mt-2 text-sm text-muted">Changing the style is free. The picture stays the same.</p> : null}
      </fieldset>

      {chips(`Who is on it (up to ${MAX_CAST})`, people)}
      {lead && people.filter((item) => chosen.includes(item.id)).length > 1 ? (
        <p className="text-sm text-muted">
          {lead.name} is the lead and stands out most. To change the lead, turn everyone off, then choose the lead first.
        </p>
      ) : null}
      {chips(`Where (up to ${MAX_PLACES})`, places)}

      <label className="block text-sm font-medium text-foreground">
        Ideas or changes (optional)
        <textarea
          value={ideas}
          onChange={(event) => setIdeas(event.target.value)}
          disabled={busy}
          maxLength={600}
          rows={2}
          placeholder="The lead in front, her two rivals behind her, rain on the glass"
          className="focus-ring mt-2 w-full rounded-md border border-border bg-background px-3 py-2 text-sm font-normal text-foreground placeholder:text-muted"
        />
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={busy || !art || !chosen.length} onClick={() => run(["poster", "banner"])}>
          {art?.poster ? "Make both again" : "Make poster and banner"} · up to {fromUsd(ART_USD * 2, usdToCredits(ART_USD) * 2)}
        </Button>
        <button type="button" className={BUTTON} disabled={busy || !art || !chosen.length} onClick={() => run(["poster"])}>
          Only the poster · up to {fromUsd(ART_USD)}
        </button>
        {art?.poster ? (
          <button type="button" className={BUTTON} disabled={busy} onClick={() => run(["banner"])}>
            Only the banner · up to {fromUsd(ART_USD)}
          </button>
        ) : null}
      </div>
      <p role="status" className="text-sm text-muted">
        {step ? WORKING[step] : ""}
      </p>
      {error ? (
        <p role="alert" className="text-sm text-accent">
          {error}
        </p>
      ) : null}
    </section>
  );
}
