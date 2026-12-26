import { HomeDashboard } from "@/components/home/HomeDashboard";
import { isAd } from "@/lib/ads/settings";
import { requireUser } from "@/lib/auth/getUser";
import { getHomeDashboardData } from "@/lib/dashboard/home-data";
import { getShowPosters } from "@/lib/dashboard/show-posters";
import { listAllSeries } from "@/lib/db/series";
import { isHiddenShow } from "@/lib/episode-plan/series";

export default async function HomePage() {
  const user = await requireUser();
  const [data, shows] = await Promise.all([
    getHomeDashboardData(user.id).catch((error) => {
      console.error("[home-page] dashboard load failed", {
        userId: user.id,
        error: error instanceof Error ? error.message : String(error),
      });
      return { recentEpisodes: [], generatingTakes: [] };
    }),
    listAllSeries()
      .catch(() => [])
      .then((every) => every.filter((show) => !isHiddenShow(show) && !isAd(show)))
      .then(async (all) => ({
        all,
        posters: await getShowPosters(all.slice(0, 6).map((show) => show.id)).catch(
          () => new Map<string, string>(),
        ),
      })),
  ]);

  return (
    <HomeDashboard
      recentEpisodes={data.recentEpisodes}
      generatingTakes={data.generatingTakes}
      shows={shows.all.map(({ id, title }) => ({ id, title, poster: shows.posters.get(id) ?? null }))}
    />
  );
}
