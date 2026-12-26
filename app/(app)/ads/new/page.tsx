import { AdMaker } from "@/components/ads/AdMaker";
import { estimateVideoUsd, resolveSceneVideoModel } from "@/lib/ai/video/catalog";
import { requireUser } from "@/lib/auth/getUser";
import { ANGLE_IMAGE_USD, OPENAI_IMAGE_BASE_USD_PER_IMAGE } from "@/lib/credits/pricing";

/** Writing takes a minute or two, and pictures finish after the reply is sent. */
export const maxDuration = 300;

export default async function NewAdPage() {
  await requireUser();
  return (
    <AdMaker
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
