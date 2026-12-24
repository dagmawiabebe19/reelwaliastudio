import "server-only";

import { wizperTranscribe } from "@/lib/ai/audio/wizper";
import type { SpokenLine } from "@/lib/film/edit-rules";
import type { FilmFinish } from "@/lib/film/store";
import { createAdminClient } from "@/lib/supabase/admin";

const SPEECH_WAIT_MS = 60_000;

/** What is said and when, read from the clips before the music goes on. Null if nothing could be read. */
export async function listen(
  film: Pick<FilmFinish, "export_id" | "raw_bucket" | "raw_path">,
  waitMs = SPEECH_WAIT_MS,
): Promise<SpokenLine[] | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const { data } = await createAdminClient().storage.from(film.raw_bucket).createSignedUrl(film.raw_path, 3600);
    if (!data) return null;
    const heard = await Promise.race([
      wizperTranscribe({ mediaUrl: data.signedUrl }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Reading the speech took too long.")), waitMs);
      }),
    ]);
    return heard.segments.map(({ start, end, text }) => ({ start, end, text }));
  } catch (error) {
    // Silent episodes end here too.
    console.warn("[film] no speech could be read", { exportId: film.export_id, error: String(error) });
    return null;
  } finally {
    clearTimeout(timer);
  }
}
