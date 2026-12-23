"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { removeVoiceSampleAction, saveVoiceSampleAction } from "@/app/(app)/series/[id]/voice-actions";
import type { IngredientCardData } from "@/lib/production/types";
import { encodeWav, trimVoice, VOICE_SAMPLE_RATE } from "@/lib/production/voices";

/** Phones save many formats. The browser turns any of them into the one the video model takes. */
async function toVoiceFile(file: File): Promise<Blob> {
  let sound: AudioBuffer;
  try {
    sound = await new OfflineAudioContext(1, 1, VOICE_SAMPLE_RATE).decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error("This file has no sound the browser can read. Try an MP3, M4A or WAV.");
  }
  const mono = new Float32Array(sound.length);
  for (let channel = 0; channel < sound.numberOfChannels; channel++) {
    sound.getChannelData(channel).forEach((sample, i) => (mono[i] += sample / sound.numberOfChannels));
  }
  return new Blob([encodeWav(trimVoice(mono, sound.sampleRate), sound.sampleRate)], { type: "audio/wav" });
}

/** One voice per person, reused in every clip where they speak. */
export function VoiceSample({
  seriesId,
  character,
  voices,
}: {
  seriesId: string;
  character: { id: string; name: string };
  voices: IngredientCardData[];
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [allowed, setAllowed] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const voice = voices.find((item) => item.characterId === character.id && item.assetUrl);

  async function run(work: () => Promise<{ error?: string }>) {
    setBusy(true);
    setError(null);
    try {
      const result = await work();
      if (result.error) setError(result.error);
      else {
        setOpen(false);
        setAllowed(false);
        router.refresh();
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The voice could not be saved.");
    }
    setBusy(false);
  }

  return (
    <div className="space-y-2 text-sm">
      {voice ? (
        <div className="flex flex-wrap items-center gap-2">
          <audio controls preload="none" src={voice.assetUrl!} aria-label={`${character.name}'s voice`} className="h-9 min-w-0 max-w-full flex-1" />
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => removeVoiceSampleAction(seriesId, voice.id))}
            className="focus-ring studio-btn studio-btn-ghost"
          >
            Remove voice
          </button>
        </div>
      ) : !open ? (
        <button type="button" onClick={() => setOpen(true)} className="focus-ring studio-btn studio-btn-ghost">
          Add a voice for {character.name}
        </button>
      ) : (
        <div className="space-y-2 rounded-md border border-border p-3">
          <p className="text-muted">
            3 to 10 seconds of one person speaking, with no music. HappyWan copies the voice, not the words.
          </p>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={allowed} onChange={(event) => setAllowed(event.target.checked)} className="mt-1" />
            This is my voice, or I have permission to use it.
          </label>
          <input
            ref={input}
            type="file"
            accept="audio/*,video/mp4,video/quicktime"
            className="hidden"
            aria-label={`Voice recording for ${character.name}`}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              void run(async () => {
                if (file.size > 50 * 1024 * 1024) return { error: "Use a file under 50 MB." };
                const form = new FormData();
                form.set("voice", await toVoiceFile(file));
                form.set("characterId", character.id);
                form.set("rights", allowed ? "yes" : "");
                return saveVoiceSampleAction(seriesId, form);
              });
            }}
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!allowed || busy}
              onClick={() => input.current?.click()}
              className="focus-ring studio-btn studio-btn-secondary"
            >
              {busy ? "Saving…" : "Choose recording"}
            </button>
            <button type="button" disabled={busy} onClick={() => setOpen(false)} className="focus-ring studio-btn studio-btn-ghost">
              Cancel
            </button>
          </div>
        </div>
      )}
      {error ? <p role="alert" className="text-red-300">{error}</p> : null}
    </div>
  );
}
