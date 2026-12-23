import "server-only";

import { randomUUID } from "crypto";
import { getActiveUserId } from "@/lib/auth/getUser";
import { getDbClient } from "@/lib/db/client";
import type { ServiceDbClient } from "@/lib/db/service-client";
import type { Asset, AssetMediaType, TablesInsert } from "@/lib/db/database.types";

export async function createAsset(
  input: {
    bucket: string;
    storagePath: string;
    mediaType: AssetMediaType;
    width?: number | null;
    height?: number | null;
    durationMs?: number | null;
    source?: "uploaded" | "generated";
    model?: string | null;
    prompt?: string | null;
  },
  options?: { db?: ServiceDbClient; ownerId?: string },
): Promise<Asset> {
  const supabase = options?.db ?? (await getDbClient());
  const ownerId = options?.ownerId ?? (await getActiveUserId());
  const payload: TablesInsert<"assets"> = {
    owner_id: ownerId,
    bucket: input.bucket,
    storage_path: input.storagePath,
    media_type: input.mediaType,
    width: input.width ?? null,
    height: input.height ?? null,
    duration_ms: input.durationMs ?? null,
    source: input.source ?? "uploaded",
    model: input.model ?? null,
    prompt: input.prompt ?? null,
  };

  const { data, error } = await supabase.from("assets").insert(payload).select().single();
  if (error) throw new Error(error.message);
  return data;
}

export async function getAsset(id: string): Promise<Asset | null> {
  const supabase = await getDbClient();
  const ownerId = await getActiveUserId();
  const { data, error } = await supabase
    .from("assets")
    .select("*")
    .eq("id", id)
    .eq("owner_id", ownerId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data;
}

export function buildGeneratedAssetPath(
  ownerId: string,
  sceneId: string,
  ext: string,
  uuid: string = randomUUID(),
): string {
  return `${ownerId}/generated/${sceneId}/${uuid}.${ext}`;
}

/** The newest picture made for this item with the same words, when saving failed before it was attached. */
export async function findUnattachedPicture(ingredientId: string, prompt: string): Promise<string | null> {
  const db = await getDbClient();
  const [item, newest] = await Promise.all([
    db.from("ingredients").select("primary_asset_id").eq("id", ingredientId).maybeSingle(),
    db
      .from("assets")
      .select("id, prompt")
      .like("storage_path", `%/generated/${ingredientId}/%`)
      .gte("created_at", new Date(Date.now() - 24 * 60 * 60_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (item.error || newest.error || !newest.data) return null;
  return newest.data.id !== item.data?.primary_asset_id && newest.data.prompt === prompt ? newest.data.id : null;
}
