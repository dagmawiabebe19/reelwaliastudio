import "server-only";

import { executeIngredientImageGeneration } from "@/lib/ai/generation/ingredient-generation";
import { executeSheetGeneration } from "@/lib/ai/generation/sheet-generation";
import { ANGLE_IMAGE_USD, OPENAI_IMAGE_BASE_USD_PER_IMAGE } from "@/lib/credits/pricing";
import {
  createCharacterSheet,
  listCharacterSheetsByCharacter,
  updateCharacterSheetStatus,
} from "@/lib/db/character-sheets";
import { listIngredientsBySeries } from "@/lib/db/ingredients";
import { listScenesByEpisode } from "@/lib/db/scenes";
import { getSeries } from "@/lib/db/series";
import { CHEAP_ANGLE_PEOPLE, splitVoice } from "@/lib/episode-plan/plan";
import { buildCharacterHeadshotPrompt } from "@/lib/production/headshot-prompt";
import { mentionsName } from "@/lib/production/name-match";
import { LOCATION_ESTABLISHING_PREFIX, SHEET_ANGLES } from "@/lib/production/prompts";
import {
  isIngredientReadyForBinding,
  isSheetReadyForBinding,
} from "@/lib/production/reference-readiness";
import { normalizeReferenceStyle } from "@/lib/production/reference-style";
import { resolveSceneReferences } from "@/lib/production/resolve-references";
import { createAdminClient } from "@/lib/supabase/admin";

/** Longer than any server run, so work in progress is never paid for twice. */
const STALE_MS = 6 * 60_000;
type Ingredient = Awaited<ReturnType<typeof listIngredientsBySeries>>[number];
type Need = {
  item: Ingredient;
  kind: "person" | "place";
  busy: boolean;
  failed: string | null;
  /** The main picture, then the cheaper angles made from it. */
  main: 0 | 1;
  angles: number;
};

const recent = (at: string) => Date.now() - new Date(at).getTime() < STALE_MS;

/** Cast and places in this episode's shots that still need pictures. Free. */
export async function listMissingPictures(seriesId: string, episodeId: string): Promise<Need[]> {
  const [ingredients, scenes] = await Promise.all([
    listIngredientsBySeries(seriesId),
    listScenesByEpisode(episodeId),
  ]);
  const script = scenes
    .filter((scene) => scene.status !== "archived")
    .map((scene) => scene.prompt ?? scene.title)
    .join("\n");
  const needs: Need[] = [];
  for (const kind of ["character", "location"] as const) {
    const named = ingredients.filter((i) => i.kind === kind && mentionsName(script, i.name));
    for (const name of new Set(named.map((i) => i.name))) {
      const same = named.filter((i) => i.name === name);
      const item = same.find(isIngredientReadyForBinding) ?? same[0];
      const ready = isIngredientReadyForBinding(item);
      if (kind === "location") {
        if (!ready) {
          needs.push({
            item,
            kind: "place",
            busy: item.generation_status === "pending" && recent(item.updated_at),
            failed: item.generation_status === "failed" ? item.generation_error : null,
            main: 1,
            angles: 0,
          });
        }
        continue;
      }
      const sheets = await listCharacterSheetsByCharacter(item.id);
      if (ready && sheets.some(isSheetReadyForBinding)) continue;
      const failedSheet = sheets.find((sheet) => sheet.status === "failed");
      const made = Math.max(0, ...sheets.map((sheet) => sheet.angles.length));
      needs.push({
        item,
        kind: "person",
        busy:
          (item.generation_status === "pending" && recent(item.updated_at)) ||
          sheets.some((sheet) => sheet.status === "pending" && recent(sheet.updated_at)),
        failed:
          item.generation_status === "failed"
            ? item.generation_error
            : (failedSheet?.generation_error ?? null),
        main: ready ? 0 : 1,
        angles: ready ? SHEET_ANGLES.length - made : SHEET_ANGLES.length,
      });
    }
  }
  return needs;
}

export function picturesUsd(needs: Need[]): number {
  let cheap = CHEAP_ANGLE_PEOPLE * SHEET_ANGLES.length;
  let usd = 0;
  for (const need of needs) {
    if (need.busy) continue;
    const angles = Math.min(need.angles, cheap);
    cheap -= angles;
    usd += (need.main + need.angles - angles) * OPENAI_IMAGE_BASE_USD_PER_IMAGE + angles * ANGLE_IMAGE_USD;
  }
  return usd;
}

/** Only one server run may work on an item. The loser simply leaves it alone. */
async function claim(item: Ingredient, status: string): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from("ingredients")
    .update({ generation_status: status, updated_at: new Date().toISOString() })
    .eq("id", item.id)
    .eq("updated_at", item.updated_at)
    .select("id");
  if (error) throw new Error(error.message);
  return Boolean(data?.length);
}

async function makePerson(need: Need, seriesId: string, episodeId: string, style: string) {
  const { item } = need;
  const ready = isIngredientReadyForBinding(item);
  if (!(await claim(item, ready ? (item.generation_status ?? "ready") : "pending"))) return;
  if (!ready) {
    const look = splitVoice(item.description ?? "").look || item.name;
    const headshot = await executeIngredientImageGeneration({
      ingredientId: item.id,
      prompt: buildCharacterHeadshotPrompt(look, { referenceStyle: style }),
    });
    if (headshot.status !== "ready") return;
  }
  const sheets = await listCharacterSheetsByCharacter(item.id);
  if (sheets.some((sheet) => sheet.status === "pending" && recent(sheet.updated_at))) return;
  const unfinished = sheets.find((sheet) => !sheet.costume_id && !isSheetReadyForBinding(sheet));
  const sheetId =
    unfinished?.id ??
    (
      await createCharacterSheet({
        seriesId,
        characterId: item.id,
        name: `${item.name} sheet`,
        episodeIds: [episodeId],
      })
    ).id;
  await updateCharacterSheetStatus(sheetId, "pending", null);
  await executeSheetGeneration(sheetId);
}

/** Make every missing picture, then attach them to the shots. Safe to run again. */
export async function makeMissingPictures(seriesId: string, episodeId: string): Promise<void> {
  const [needs, series] = await Promise.all([
    listMissingPictures(seriesId, episodeId),
    getSeries(seriesId),
  ]);
  const style = normalizeReferenceStyle(series?.reference_style);
  const results = await Promise.allSettled(
    needs
      .filter((need) => !need.busy)
      .map(async (need) => {
        if (need.kind === "person") return makePerson(need, seriesId, episodeId, style);
        if (!(await claim(need.item, "pending"))) return;
        await executeIngredientImageGeneration({
          ingredientId: need.item.id,
          prompt: LOCATION_ESTABLISHING_PREFIX + (need.item.description || need.item.name),
        });
      }),
  );
  for (const result of results) {
    if (result.status === "rejected") console.error("[episode-plan] picture failed", result.reason);
  }
  for (const scene of await listScenesByEpisode(episodeId)) {
    if (scene.status === "archived") continue;
    await resolveSceneReferences({ sceneId: scene.id, seriesId, episodeId, autoBind: true });
  }
}
