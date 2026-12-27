import "server-only";

import { notFound } from "next/navigation";
import { listIngredientsBySeries, verifySeriesOwnership } from "@/lib/db/ingredients";
import { getSeries } from "@/lib/db/series";
import { savedScriptChars } from "@/lib/episode-plan/saved-script";
import { toBible } from "@/lib/episode-plan/series";
import { isUuid } from "@/lib/validation/uuid";

/** The show an episode or story is written for. Not found when it belongs to someone else. */
export async function loadStoryShow(id: string) {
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
