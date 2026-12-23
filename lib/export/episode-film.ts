import "server-only";

import { after } from "next/server";
import { getActiveUserId } from "@/lib/auth/getUser";
import { verifyEpisodeOwnership } from "@/lib/db/audio-lines";
import { startFilm } from "@/lib/export/start-film";
import { runVideoJobs } from "@/lib/video-jobs";

export async function queueEpisodeFilmExport(episodeId: string, seriesId: string): Promise<string> {
  await verifyEpisodeOwnership(episodeId);
  const exportId = await startFilm({ episodeId, seriesId, userId: await getActiveUserId() });
  after(() => runVideoJobs());
  return exportId;
}
