import "server-only";

import { getEpisode } from "@/lib/db/episodes";
import { episodeName } from "@/lib/export/names";

/** File name for captions: "EP_01 - Title" when they belong to an episode. */
export async function captionJobName(job: { title: string; episode_id: string | null }): Promise<string> {
  const episode = job.episode_id ? await getEpisode(job.episode_id).catch(() => null) : null;
  return episode ? episodeName({ sort_order: episode.sort_order, title: job.title }) : job.title;
}
