import "server-only";

import { getDbClient } from "@/lib/db/client";
import type { EpisodeExport } from "@/lib/db/database.types";

export async function getLatestEpisodeExport(episodeId: string): Promise<EpisodeExport | null> {
  const supabase = await getDbClient();
  const { data, error } = await supabase
    .from("episode_exports")
    .select("*")
    .eq("episode_id", episodeId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data;
}
