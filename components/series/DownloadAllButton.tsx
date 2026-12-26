"use client";

import { useEffect, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ICON_SM, ICON_STROKE } from "@/components/ui/icon";
import type { FinishedList } from "@/lib/export/finished";
import { crc32, zipBlob, type ZipEntry } from "@/lib/export/zip";

async function getList(seriesId: string): Promise<FinishedList> {
  const response = await fetch(`/api/series/${seriesId}/finished`, { cache: "no-store" });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "Could not load the episodes.");
  return body;
}

async function getVideo(
  file: FinishedList["files"][number],
  onProgress: (part: number) => void,
): Promise<ZipEntry> {
  const response = await fetch(file.url);
  if (!response.ok || !response.body) throw new Error("No video");
  const total = Number(response.headers.get("content-length"));
  const reader = response.body.getReader();
  const pieces: BlobPart[] = [];
  let size = 0;
  let crc = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    pieces.push(value);
    size += value.length;
    crc = crc32(value, crc);
    if (total) onProgress(size / total);
  }
  if (!size || (total && size !== total)) throw new Error("Video stopped early");
  return { name: file.name, data: new Blob(pieces), crc };
}

/** Saves the finished video of every episode as one ZIP. Shown only when there is something to save. */
export function DownloadAllButton({ seriesId }: { seriesId: string }) {
  const [list, setList] = useState<FinishedList | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);

  useEffect(() => {
    let current = true;
    getList(seriesId).then(
      (next) => current && setList(next),
      (error) => console.error("[download-all]", error),
    );
    return () => {
      current = false;
    };
  }, [seriesId]);

  // Leaving the site would lose the download.
  const busy = progress !== null;
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  async function download() {
    setMessage(null);
    setProgress("Getting ready…");
    try {
      // Links last an hour, and an episode may have finished since the page opened.
      const fresh = await getList(seriesId);
      setList(fresh);
      if (!fresh.files.length) throw new Error("No finished episodes to download.");
      const entries: ZipEntry[] = [];
      for (const [index, file] of fresh.files.entries()) {
        const show = (part: number) =>
          setProgress(`Downloading ${index + 1} of ${fresh.files.length} · ${Math.floor(part * 100)}%`);
        show(0);
        entries.push(
          await getVideo(file, show)
            .catch(() => getVideo(file, show))
            .catch(() => {
              throw new Error(`${file.name} did not download, so nothing was saved. Check your internet and try again.`);
            }),
        );
      }
      const url = URL.createObjectURL(zipBlob(entries));
      const link = document.createElement("a");
      link.href = url;
      link.download = fresh.fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      const count = `${entries.length} finished ${entries.length === 1 ? "episode" : "episodes"}`;
      const left = fresh.missing ? ` ${fresh.missing} not finished yet, so not included.` : "";
      setMessage({ text: `Your ZIP has ${count}.${left}`, bad: false });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : "The download did not finish.", bad: true });
    } finally {
      setProgress(null);
    }
  }

  if (!list?.files.length) return null;
  const Icon = busy ? Loader2 : Download;
  return (
    <>
      <Button type="button" variant="secondary" disabled={busy} onClick={() => void download()}>
        <Icon className={`${ICON_SM} ${busy ? "animate-spin" : ""}`} strokeWidth={ICON_STROKE} aria-hidden />
        <span className="tabular-nums">{progress ?? `Download all finished (${list.files.length})`}</span>
      </Button>
      {busy || message ? (
        <p
          role={message?.bad ? "alert" : "status"}
          className={`order-last basis-full text-sm sm:text-right ${message?.bad ? "text-red-300" : "text-muted"}`}
        >
          {busy ? "Keep the Studio open until your ZIP is saved." : message?.text}
        </p>
      ) : null}
    </>
  );
}
