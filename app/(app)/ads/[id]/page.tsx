import Link from "next/link";
import { notFound } from "next/navigation";
import { AdVersions } from "@/components/ads/AdVersions";
import { HideShowButton } from "@/components/series/HideShowButton";
import { PageHeader } from "@/components/ui/PageHeader";
import { toAd } from "@/lib/ads/settings";
import { requireUser } from "@/lib/auth/getUser";
import { listEpisodesBySeries } from "@/lib/db/episodes";
import { listIngredientsBySeries, verifySeriesOwnership } from "@/lib/db/ingredients";
import { getSeries } from "@/lib/db/series";
import { toBible } from "@/lib/episode-plan/series";
import { resolveAssetUrls } from "@/lib/storage/resolve-urls";
import { isUuid } from "@/lib/validation/uuid";

/** Pictures and clips carry on after the reply is sent. */
export const maxDuration = 300;

export default async function AdPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [series, episodes, ingredients] = await Promise.all([
    getSeries(id),
    listEpisodesBySeries(id, "active"),
    listIngredientsBySeries(id),
    verifySeriesOwnership(id),
  ]).catch(() => notFound());
  const bible = toBible(series?.bible);
  const ad = toAd(bible.ad);
  if (!series || !ad) notFound();
  const pictures = await resolveAssetUrls(
    ingredients.filter((item) => ["character", "location", "prop"].includes(item.kind) && item.assets),
  );

  return (
    <section>
      <PageHeader
        title={series.title}
        description={`${ad.seconds} second ad, ${series.default_orientation === "landscape" ? "wide" : "vertical"}`}
        actions={
          <span className="flex items-center gap-3">
            <Link href="/ads" className="link-muted text-sm">
              All ads
            </Link>
            <HideShowButton seriesId={id} hidden={bible.hidden === true} kind="ad" />
          </span>
        }
      />
      <AdVersions
        ad={{
          id,
          seconds: ad.seconds,
          film: series.default_orientation === "landscape",
          picked: ad.picked,
          versions: ad.versions.flatMap(({ episodeId, angle }) => {
            const episode = episodes.find((item) => item.id === episodeId);
            return episode ? [{ episodeId, title: episode.title, angle }] : [];
          }),
        }}
      />
      {pictures.length ? (
        <section className="mt-8">
          <h2 className="mb-2 text-base font-semibold text-foreground">Cast, places and product</h2>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {pictures.map((item) => (
              <li key={item.id} className="text-sm text-muted">
                {item.assetUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.assetUrl} alt={item.name} loading="lazy" className="aspect-square w-full rounded-lg border border-border bg-surface object-cover" />
                ) : null}
                <span className="mt-1 block">{item.name}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </section>
  );
}
