"use server";

import { revalidatePath } from "next/cache";
import { runVoiceGeneration } from "@/lib/ai/voice";
import { retryVoiceGeneration } from "@/lib/ai/generation/voice-retry";
import { getActiveUserId } from "@/lib/auth/getUser";
import { createAsset } from "@/lib/db/assets";
import { getDbClient } from "@/lib/db/client";
import { createIngredient, deleteIngredient, getIngredient, listIngredientsBySeries, updateIngredient, verifySeriesOwnership } from "@/lib/db/ingredients";
import { bindIngredientToScene } from "@/lib/db/scene-ingredients";
import { MIN_VOICE_SECONDS, readVoiceWav } from "@/lib/production/voices";

/** Save the voice a character uses in every clip. Free. */
export async function saveVoiceSampleAction(seriesId: string, form: FormData): Promise<{ error?: string }> {
  try {
    await verifySeriesOwnership(seriesId);
    if (form.get("rights") !== "yes") return { error: "Confirm that you may use this voice." };
    const character = await getIngredient(String(form.get("characterId") ?? ""));
    if (!character || character.series_id !== seriesId || character.kind !== "character") {
      return { error: "Character not found." };
    }
    const file = form.get("voice");
    const bytes = file instanceof Blob ? new Uint8Array(await file.arrayBuffer()) : null;
    const seconds = bytes && readVoiceWav(bytes);
    if (!bytes || !seconds || seconds < MIN_VOICE_SECONDS) return { error: "This recording can't be used. Try another one." };

    const storagePath = `${await getActiveUserId()}/${seriesId}/voice-${crypto.randomUUID()}.wav`;
    const db = await getDbClient();
    const { error } = await db.storage.from("audio").upload(storagePath, bytes, { contentType: "audio/wav" });
    if (error) throw new Error(error.message);
    const asset = await createAsset({
      bucket: "audio",
      storagePath,
      mediaType: "audio",
      durationMs: Math.round(seconds * 1000),
    });
    const rights = { voice_rights_confirmed_at: new Date().toISOString() };
    const old = (await listIngredientsBySeries(seriesId)).find(
      (item) => item.kind === "voice" && item.character_id === character.id,
    );
    const voice =
      old ??
      (await createIngredient({
        seriesId,
        kind: "voice",
        name: `${character.name} voice`,
        characterId: character.id,
        mediaType: "audio",
      }));
    await updateIngredient(voice.id, {
      primary_asset_id: asset.id,
      generation_status: "ready",
      generation_error: null,
      metadata: rights,
    });
    revalidatePath(`/series/${seriesId}`, "layout");
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : "The voice could not be saved." };
  }
}

export async function removeVoiceSampleAction(seriesId: string, voiceId: string): Promise<{ error?: string }> {
  try {
    await verifySeriesOwnership(seriesId);
    const voice = await getIngredient(voiceId);
    if (!voice || voice.series_id !== seriesId || voice.kind !== "voice") return { error: "Voice not found." };
    await deleteIngredient(voiceId);
    revalidatePath(`/series/${seriesId}`, "layout");
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : "The voice could not be removed." };
  }
}

export async function generateVoiceAction(seriesId: string, formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const characterId = String(formData.get("characterId") ?? "").trim() || null;
  if (!name || !description) return { error: "Name and voice description are required." };

  try {
    await verifySeriesOwnership(seriesId);
    const ingredient = await createIngredient({
      seriesId,
      kind: "voice",
      name,
      description,
      characterId,
      mediaType: "audio",
      generationStatus: "pending",
    });

    const result = await runVoiceGeneration({
      text: description,
      voiceId: ingredient.id,
      description,
      characterId,
    });

    if (result.error) {
      // Description-only voice until audio provider is wired.
      await updateIngredient(ingredient.id, {
        generation_status: "ready",
        generation_error: null,
      });
      revalidatePath(`/series/${seriesId}`);
      return { ingredientId: ingredient.id, ref_tag: ingredient.ref_tag };
    }

    await updateIngredient(ingredient.id, {
      generation_status: "ready",
      generation_error: null,
    });

    revalidatePath(`/series/${seriesId}`);
    return { ingredientId: ingredient.id, ref_tag: ingredient.ref_tag };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to create voice." };
  }
}

export async function retryVoiceAction(ingredientId: string, seriesId: string) {
  try {
    await verifySeriesOwnership(seriesId);
    const result = await retryVoiceGeneration(ingredientId, `/series/${seriesId}`);
    if (result.status === "failed") {
      return { error: result.error ?? "Voice setup failed." };
    }
    return { ingredientId, status: result.status };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to retry voice." };
  }
}

export async function mergeVoicesAction(
  seriesId: string,
  keepId: string,
  mergeIds: string[],
) {
  if (mergeIds.length === 0) {
    return { error: "No voices selected to merge." };
  }

  try {
    await verifySeriesOwnership(seriesId);
    const keep = await getIngredient(keepId);
    if (!keep || keep.series_id !== seriesId || keep.kind !== "voice") {
      return { error: "Keep voice not found." };
    }

    const supabase = await getDbClient();

    for (const mergeId of mergeIds) {
      if (mergeId === keepId) continue;
      const loser = await getIngredient(mergeId);
      if (!loser || loser.series_id !== seriesId || loser.kind !== "voice") {
        return { error: `Voice ${mergeId} not found.` };
      }

      const { data: bindings, error: bindError } = await supabase
        .from("scene_ingredients")
        .select("scene_id, role")
        .eq("ingredient_id", mergeId);

      if (bindError) throw new Error(bindError.message);

      for (const binding of bindings ?? []) {
        const { data: existing } = await supabase
          .from("scene_ingredients")
          .select("ingredient_id")
          .eq("scene_id", binding.scene_id)
          .eq("ingredient_id", keepId)
          .maybeSingle();

        if (existing) {
          await supabase
            .from("scene_ingredients")
            .delete()
            .eq("scene_id", binding.scene_id)
            .eq("ingredient_id", mergeId);
        } else {
          await bindIngredientToScene(binding.scene_id, keepId, binding.role);
          await supabase
            .from("scene_ingredients")
            .delete()
            .eq("scene_id", binding.scene_id)
            .eq("ingredient_id", mergeId);
        }
      }

      const { error: deleteError } = await supabase
        .from("ingredients")
        .delete()
        .eq("id", mergeId);
      if (deleteError) throw new Error(deleteError.message);
    }

    revalidatePath(`/series/${seriesId}`);
    return { success: true as const, keepId };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Merge failed." };
  }
}
