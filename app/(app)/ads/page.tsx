import Link from "next/link";
import { HideShowButton } from "@/components/series/HideShowButton";
import { PageHeader } from "@/components/ui/PageHeader";
import { toAd } from "@/lib/ads/settings";
import { requireUser } from "@/lib/auth/getUser";
import { listAllSeries } from "@/lib/db/series";
import { toBible } from "@/lib/episode-plan/series";

export default async function AdsPage() {
  await requireUser();
  const ads = (await listAllSeries()).flatMap((show) => {
    const bible = toBible(show.bible);
    const ad = toAd(bible.ad);
    return ad ? [{ id: show.id, title: show.title, hidden: bible.hidden === true, wide: show.default_orientation === "landscape", ad }] : [];
  });
  const shown = ads.filter((item) => !item.hidden);
  const hidden = ads.filter((item) => item.hidden);

  return (
    <section>
      <PageHeader
        title="Ads"
        description="Every ad is made in two versions, so you can pick the better one."
        actions={
          <Link href="/ads/new" className="focus-ring studio-btn studio-btn-primary">
            Make an ad
          </Link>
        }
      />
      {shown.length ? (
        <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
          {shown.map(({ id, title, wide, ad }) => (
            <li key={id}>
              <Link href={`/ads/${id}`} className="focus-ring flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface-elevated">
                <span className="font-medium text-foreground">{title}</span>
                <span className="text-sm text-muted">
                  {ad.seconds} seconds · {wide ? "Wide" : "Vertical"}
                  {ad.picked ? " · Version picked" : ""}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No ads yet. Press Make an ad and paste your brief.</p>
      )}
      {hidden.length ? (
        <details className="mt-8 text-sm text-muted">
          <summary className="focus-ring inline-block cursor-pointer rounded hover:text-foreground">Hidden ads ({hidden.length})</summary>
          <ul className="mt-2 max-w-md space-y-1">
            {hidden.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3">
                <Link href={`/ads/${item.id}`} className="focus-ring min-w-0 truncate rounded hover:text-foreground">
                  {item.title}
                </Link>
                <HideShowButton seriesId={item.id} hidden kind="ad" />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
