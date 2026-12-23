import "server-only";

import { collectBoundVideoReferenceAssets } from "@/lib/production/resolve-references";
import { validateSceneReferencesForVideoGeneration } from "@/lib/production/reference-readiness";
import type { VideoReferenceImage } from "@/lib/ai/video/types";

export async function validateVideoReferences(
  sceneId: string,
  options?: { seriesId?: string; episodeId?: string; maxImages?: number },
): Promise<
  | { ok: true; references: VideoReferenceImage[] }
  | { ok: false; error: string }
> {
  const readiness = await validateSceneReferencesForVideoGeneration(sceneId, {
    ...options,
    repair: true,
  });
  if (!readiness.ok) {
    return readiness;
  }

  const references = await collectBoundVideoReferenceAssets(sceneId, options?.maxImages);
  if (!references.length) {
    return {
      ok: false,
      error:
        "Bind a character sheet or location to generate — mention them in the segment prompt to auto-bind references.",
    };
  }

  const usable = references.filter((ref) => ref.signedUrl || ref.bucket);
  if (!usable.length) {
    return {
      ok: false,
      error:
        "Bound references are missing usable images (failed, generating, or not uploaded). Regenerate or re-bind ready assets before video.",
    };
  }

  return { ok: true, references: usable };
}
