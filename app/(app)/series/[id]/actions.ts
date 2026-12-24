"use server";

import { revalidatePath } from "next/cache";
import { randomUUID } from "crypto";
import { getActiveUserId } from "@/lib/auth/getUser";
import { createEpisode, updateEpisodeStatus } from "@/lib/db/episodes";
import { deleteIngredientWithCleanup } from "@/lib/db/delete";
import { updateIngredient, verifySeriesOwnership } from "@/lib/db/ingredients";
import {
  getSeries,
  updateSeries,
  updateSeriesBrief,
  updateSeriesOrientation,
} from "@/lib/db/series";
import { cleanShowTitle, toBible } from "@/lib/episode-plan/series";
import { updateSeriesMemoryMarkdown } from "@/lib/db/series-memory";
import { finalizeIngredientUpload } from "@/lib/storage/finalize-ingredient";
import { bucketForIngredient } from "@/lib/storage/buckets";
import { buildIngredientStoragePath } from "@/lib/storage/paths";
import type { IngredientKind, Orientation } from "@/lib/db/types";
import type { StorageBucket } from "@/lib/storage/buckets";

const MAX_INGREDIENT_BYTES: Record<StorageBucket, number> = {
  assets: 52_428_800,
  references: 104_857_600,
  audio: 52_428_800,
};

export async function prepareIngredientUploadAction(
  seriesId: string,
  input: {
    kind: IngredientKind;
    filename: string;
    contentType: string;
    contentLength: number;
  },
) {
  try {
    await verifySeriesOwnership(seriesId);
    const ownerId = await getActiveUserId();
    const bucket = bucketForIngredient(input.kind);
    const maxBytes = MAX_INGREDIENT_BYTES[bucket];

    if (input.contentLength > maxBytes) {
      return {
        error: `File exceeds the ${Math.round(maxBytes / 1_048_576)} MB limit for this bucket.`,
      };
    }

    const storagePath = buildIngredientStoragePath(
      ownerId,
      seriesId,
      input.kind,
      input.filename,
      randomUUID(),
    );

    return {
      uploadMethod: "direct" as const,
      bucket,
      storagePath,
    };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Failed to prepare upload.",
    };
  }
}

export async function finalizeIngredientUploadAction(
  seriesId: string,
  input: {
    kind: IngredientKind;
    bucket: string;
    storagePath: string;
    name: string;
    description?: string;
    contentType: string;
    width?: number | null;
    height?: number | null;
  },
) {
  try {
    await finalizeIngredientUpload({
      seriesId,
      kind: input.kind,
      bucket: input.bucket,
      storagePath: input.storagePath,
      name: input.name,
      description: input.description,
      contentType: input.contentType,
      width: input.width,
      height: input.height,
    });
    revalidatePath(`/series/${seriesId}`);
    return { success: true as const };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Failed to register upload.",
    };
  }
}

export async function createEpisodeAction(seriesId: string, formData: FormData) {
  const title = String(formData.get("title") ?? "").trim();
  const logline = String(formData.get("logline") ?? "").trim();
  if (!title) return { error: "Episode title is required." };

  try {
    await verifySeriesOwnership(seriesId);
    await createEpisode(seriesId, title, logline || undefined);
    revalidatePath(`/series/${seriesId}`);
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to create episode." };
  }
}

export async function setEpisodeStatusAction(
  episodeId: string,
  seriesId: string,
  status: "active" | "archived",
) {
  try {
    await updateEpisodeStatus(episodeId, status);
    revalidatePath(`/series/${seriesId}`);
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to update episode." };
  }
}

export async function updateIngredientAction(
  ingredientId: string,
  seriesId: string,
  formData: FormData,
) {
  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  if (!name) return { error: "Name is required." };

  try {
    await updateIngredient(ingredientId, { name, description: description || null });
    revalidatePath(`/series/${seriesId}`);
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Update failed." };
  }
}

export async function deleteIngredientAction(ingredientId: string, seriesId: string) {
  try {
    await deleteIngredientWithCleanup(ingredientId, seriesId);
    revalidatePath(`/series/${seriesId}`);
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Delete failed." };
  }
}

export async function saveSeriesBriefAction(seriesId: string, briefMarkdown: string) {
  try {
    await updateSeriesBrief(seriesId, briefMarkdown);
    revalidatePath(`/series/${seriesId}`);
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Save failed." };
  }
}

export async function updateSeriesBriefAction(seriesId: string, briefMarkdown: string) {
  return saveSeriesBriefAction(seriesId, briefMarkdown);
}

export async function updateSeriesSynopsisAction(seriesId: string, synopsis: string) {
  try {
    await verifySeriesOwnership(seriesId);
    const series = await getSeries(seriesId);
    if (!series) return { error: "Show not found." };
    const bible = toBible({ ...toBible(series.bible), synopsis: String(synopsis ?? "") });
    await updateSeries(seriesId, { bible });
    revalidatePath(`/series/${seriesId}`);
    return { synopsis: bible.synopsis };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Save failed." };
  }
}

/** Only the name changes. The slug stays, so files already made keep their names. */
export async function renameShowAction(seriesId: string, title: string) {
  try {
    await verifySeriesOwnership(seriesId);
    const next = cleanShowTitle(title);
    if (!next) return { error: "Give the show a title." };
    await updateSeries(seriesId, { title: next });
    revalidatePath("/", "layout");
    return { title: next };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Save failed." };
  }
}

/** Put a show away, or bring it back. Never deletes anything. */
export async function setShowHiddenAction(seriesId: string, hidden: boolean) {
  try {
    await verifySeriesOwnership(seriesId);
    const series = await getSeries(seriesId);
    if (!series) return { error: "Show not found." };
    await updateSeries(seriesId, { bible: toBible({ ...toBible(series.bible), hidden: hidden === true }) });
    revalidatePath("/", "layout");
    return { error: null };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not change this show." };
  }
}

export async function updateSeriesMemoryAction(seriesId: string, memoryMarkdown: string) {
  try {
    await updateSeriesMemoryMarkdown(seriesId, memoryMarkdown);
    revalidatePath(`/series/${seriesId}`);
    revalidatePath(`/series/${seriesId}/episodes`, "layout");
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Save failed." };
  }
}

export async function appendSeriesMemoryEntryAction(
  seriesId: string,
  entry: string,
  section: "world" | "preferences" = "preferences",
) {
  try {
    const { getSeriesMemoryMarkdown, updateSeriesMemoryMarkdown } = await import(
      "@/lib/db/series-memory"
    );
    const { appendSeriesMemoryEntry } = await import("@/lib/series/memory");
    const current = await getSeriesMemoryMarkdown(seriesId);
    const next = appendSeriesMemoryEntry(current, entry, section);
    await updateSeriesMemoryMarkdown(seriesId, next);
    revalidatePath(`/series/${seriesId}`);
    revalidatePath(`/series/${seriesId}/episodes`, "layout");
    return { success: true, memoryMarkdown: next };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Save failed." };
  }
}

export async function updateSeriesOrientationAction(
  seriesId: string,
  orientation: Orientation,
) {
  try {
    await updateSeriesOrientation(seriesId, orientation);
    revalidatePath(`/series/${seriesId}`);
    return { success: true };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Failed to update orientation.",
    };
  }
}
