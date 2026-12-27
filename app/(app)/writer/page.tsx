import { StoryRoom } from "@/components/writer/StoryRoom";
import { toAd } from "@/lib/ads/settings";
import { requireUser } from "@/lib/auth/getUser";
import { listEpisodesBySeries } from "@/lib/db/episodes";
import { listAllSeries } from "@/lib/db/series";
import { loadStoryShow } from "@/lib/episode-plan/load-show";
import { toBible } from "@/lib/episode-plan/series";

export const metadata = { title: "ReelWalia Writer" };
/** One story pass can take a few minutes. */
export const maxDuration = 300;

/** `/writer` starts a new show. `/writer?series=ID` works on one that exists. */
export default async function WriterPage({ searchParams }: { searchParams: Promise<{ series?: string }> }) {
  await requireUser();
  const { series } = await searchParams;
  // Checked first, so nothing is read for a show that belongs to someone else.
  const show = series ? await loadStoryShow(series) : null;
  const [all, episodes] = await Promise.all([listAllSeries(), show ? listEpisodesBySeries(show.id) : []]);
  const shows = all
    .filter((item) => {
      const bible = toBible(item.bible);
      return !bible.hidden && !toAd(bible.ad);
    })
    .map((item) => ({ id: item.id, title: item.title }));
  return <StoryRoom key={series ?? "new"} show={show} shows={shows} made={episodes.length} />;
}
