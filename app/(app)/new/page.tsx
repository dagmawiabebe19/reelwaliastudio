import { NewStory } from "@/components/new/NewStory";
import { estimateVideoUsd, resolveSceneVideoModel } from "@/lib/ai/video/catalog";
import { requireUser } from "@/lib/auth/getUser";
import { ANGLE_IMAGE_USD, OPENAI_IMAGE_BASE_USD_PER_IMAGE } from "@/lib/credits/pricing";
import { loadStoryShow } from "@/lib/episode-plan/load-show";

/** Writing takes a minute or two, and pictures finish after the reply is sent. */
export const maxDuration = 300;

/** `/new` makes a new series. `/new?series=ID` adds an episode, `&episode=2` from the outline. */
export default async function NewPage({
  searchParams,
}: {
  searchParams: Promise<{ series?: string; episode?: string }>;
}) {
  await requireUser();
  const { series, episode } = await searchParams;
  const show = series ? await loadStoryShow(series) : null;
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
