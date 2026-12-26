import { episodeFileName } from "@/lib/export/names";

type EpisodeRow = { id: string; sort_order: number; title: string };
type ExportRow = { episode_id: string; asset_id: string | null; status: string; created_at: string };

export type FinishedList = {
  fileName: string;
  files: { name: string; url: string }[];
  /** Episodes with no finished video yet. */
  missing: number;
};

/** The newest finished video of each episode, in order. An update still being made does not hide the last finished one. */
export function pickFinished(episodes: EpisodeRow[], exports: ExportRow[]): { name: string; assetId: string }[] {
  const newest = new Map<string, ExportRow>();
  for (const row of exports) {
    if (row.status !== "ready" || !row.asset_id) continue;
    const seen = newest.get(row.episode_id);
    if (!seen || Date.parse(row.created_at) > Date.parse(seen.created_at)) newest.set(row.episode_id, row);
  }
  const used = new Set<string>();
  return [...episodes]
    .sort((a, b) => a.sort_order - b.sort_order)
    .flatMap((episode) => {
      const assetId = newest.get(episode.id)?.asset_id;
      if (!assetId) return [];
      let name = episodeFileName(episode);
      for (let copy = 2; used.has(name.toLowerCase()); copy += 1) name = episodeFileName(episode, ` (${copy}).mp4`);
      used.add(name.toLowerCase());
      return [{ name, assetId }];
    });
}

export function showZipName(title: string): string {
  const name = title.replace(/[^\p{L}\p{M}\p{N} _-]/gu, "").replace(/\s+/g, " ").trim();
  return `${name.slice(0, 100).trim() || "Show"} - Episodes.zip`;
}
