import { episodeBucketLabel } from "@/lib/storyboard/episode-buckets";

/** Adds the number once, even if the title already starts with it. */
export function episodeName(episode: { sort_order: number; title: string }): string {
  const code = episodeBucketLabel(episode.sort_order);
  const title = episode.title.replace(/^\s*EP[ _]?\d+\s*[-:.]?\s*/i, "").trim();
  return title ? `${code} - ${title}` : code;
}

/** "EP_01 - The Door.mp4": safe on every computer. */
export function episodeFileName(episode: { sort_order: number; title: string }, ending = ".mp4"): string {
  const name = episodeName(episode).replace(/[^\p{L}\p{M}\p{N} _-]/gu, "").replace(/\s+/g, " ").trim();
  return `${name.slice(0, 100).trim()}${ending}`;
}
