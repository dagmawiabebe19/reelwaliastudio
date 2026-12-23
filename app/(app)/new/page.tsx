import { NewEpisode } from "@/components/new/NewEpisode";
import { estimateVideoUsd, resolveSceneVideoModel } from "@/lib/ai/video/catalog";
import { OPENAI_IMAGE_BASE_USD_PER_IMAGE } from "@/lib/credits/pricing";
import { listIngredientsBySeries } from "@/lib/db/ingredients";
import { listAllSeries } from "@/lib/db/series";
import { requireUser } from "@/lib/auth/getUser";

/** Cast and place pictures finish after the reply is sent. */
export const maxDuration = 300;

export default async function NewEpisodePage({
  searchParams,
}: {
  searchParams: Promise<{ series?: string }>;
}) {
  await requireUser();
  const [{ series: wanted }, shows] = await Promise.all([searchParams, listAllSeries()]);
  const known = await Promise.all(
    shows.map(async (show) => {
      const items = await listIngredientsBySeries(show.id);
      return {
        id: show.id,
        title: show.title,
        film: show.default_orientation === "landscape",
        people: items.filter((item) => item.kind === "character").map((item) => item.name),
        places: items.filter((item) => item.kind === "location").map((item) => item.name),
      };
    }),
  );

  return (
    <NewEpisode
      shows={known}
      initialShowId={shows.some((show) => show.id === wanted) ? wanted! : (shows[0]?.id ?? "")}
      price={{
        videoPerSecond: estimateVideoUsd({
          modelId: resolveSceneVideoModel(null).id,
          resolution: "720p",
          durationSeconds: 1,
        }),
        perPicture: OPENAI_IMAGE_BASE_USD_PER_IMAGE,
      }}
    />
  );
}
