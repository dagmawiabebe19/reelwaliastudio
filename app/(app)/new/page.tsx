import { notFound } from "next/navigation";
import { NewStory } from "@/components/new/NewStory";
import { estimateVideoUsd, resolveSceneVideoModel } from "@/lib/ai/video/catalog";
import { requireUser } from "@/lib/auth/getUser";
import { ANGLE_IMAGE_USD, OPENAI_IMAGE_BASE_USD_PER_IMAGE } from "@/lib/credits/pricing";
import { listIngredientsBySeries, verifySeriesOwnership } from "@/lib/db/ingredients";
import { getSeries } from "@/lib/db/series";
import { savedScriptChars } from "@/lib/episode-plan/saved-script";
import { toBible } from "@/lib/episode-plan/series";
import { isUuid } from "@/lib/validation/uuid";

/** Writing takes a minute or two, and pictures finish after the reply is sent. */
export const maxDuration = 300;

async function loadShow(id: string) {
  if (!isUuid(id)) notFound();
  const [series, items, , scriptChars] = await Promise.all([
    getSeries(id),
    listIngredientsBySeries(id),
    verifySeriesOwnership(id),
    savedScriptChars(id),
  ]).catch(() => notFound());
  if (!series) notFound();
  return {
    id,
    title: series.title,
    film: series.default_orientation === "landscape",
    people: items.filter((item) => item.kind === "character").map((item) => item.name),
    places: items.filter((item) => item.kind === "location").map((item) => item.name),
    bible: toBible(series.bible),
    scriptChars,
  };
}

/** `/new` makes a new series. `/new?series=ID` adds an episode, `&episode=2` from the outline. */
export default async function NewPage({
  searchParams,
}: {
  searchParams: Promise<{ series?: string; episode?: string }>;
}) {
  await requireUser();
  const { series, episode } = await searchParams;
  const show = series ? await loadShow(series) : null;
  const planned = show?.bible.outline[Number(episode) - 1];

  return (
    <NewStory
      key={`${series ?? "new"}:${episode ?? ""}`}
      show={show}
      idea={planned ? `${planned.title}: ${planned.logline}` : ""}
      price={{
        videoPerSecond: estimateVideoUsd({
          modelId: resolveSceneVideoModel(null).id,
          resolution: "720p",
          durationSeconds: 1,
        }),
        perPicture: OPENAI_IMAGE_BASE_USD_PER_IMAGE,
        perAngle: ANGLE_IMAGE_USD,
      }}
    />
  );
}
