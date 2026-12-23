import { HomeDashboard } from "@/components/home/HomeDashboard";
import { requireUser } from "@/lib/auth/getUser";
import { getHomeDashboardData } from "@/lib/dashboard/home-data";
import { listAllSeries } from "@/lib/db/series";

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
    listAllSeries().catch(() => []),
  ]);

  return (
    <HomeDashboard
      recentEpisodes={data.recentEpisodes}
      generatingTakes={data.generatingTakes}
      shows={shows.map(({ id, title }) => ({ id, title }))}
    />
  );
}
