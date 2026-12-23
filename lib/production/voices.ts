import { spokenWords } from "@/lib/episode-plan/plan";
import { mentionsName } from "@/lib/production/name-match";

/** Alibaba takes 2 to 45 seconds a clip and 45 in total, so four people fit. */
export const MIN_VOICE_SECONDS = 3;
export const MAX_VOICE_SECONDS = 10;
export const MAX_VOICES = 4;
export const VOICE_SAMPLE_RATE = 24_000;
/** Ten seconds of 16-bit sound, plus the file's header. */
export const MAX_VOICE_BYTES = MAX_VOICE_SECONDS * VOICE_SAMPLE_RATE * 2 + 1024;

export type VoiceReference = { name: string; bucket: string; storagePath: string };
type Item = {
  id: string;
  kind: string;
  name: string;
  character_id: string | null;
  assets: { bucket: string; storage_path: string; media_type: string } | null;
};

/** Voice samples of the people in a shot. None when nobody speaks, so silent shots stay silent. */
export function voicesForShot(prompt: string, ingredients: Item[]): VoiceReference[] {
  if (!spokenWords(prompt)) return [];
  const voices: VoiceReference[] = [];
  for (const voice of ingredients) {
    if (voice.kind !== "voice" || voice.assets?.media_type !== "audio" || !voice.character_id) continue;
    const person = ingredients.find((item) => item.id === voice.character_id);
    if (!person || !mentionsName(prompt, person.name)) continue;
    if (voices.some((other) => other.name === person.name)) continue;
    voices.push({ name: person.name, bucket: voice.assets.bucket, storagePath: voice.assets.storage_path });
  }
  return voices.slice(0, MAX_VOICES);
}

/** Drop the silence before the first word and keep the first ten seconds. */
export function trimVoice(samples: Float32Array, rate: number): Float32Array {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  if (peak < 0.01) throw new Error("This recording is silent. Try another one.");
  const first = samples.findIndex((sample) => Math.abs(sample) > peak * 0.1);
  const start = Math.max(0, first - Math.round(rate * 0.1));
  const voice = samples.slice(start, start + MAX_VOICE_SECONDS * rate);
  if (voice.length < MIN_VOICE_SECONDS * rate) {
    throw new Error(`Use a recording with at least ${MIN_VOICE_SECONDS} seconds of speech.`);
  }
  return voice;
}

export function encodeWav(samples: Float32Array, rate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (at: number, value: string) =>
    [...value].forEach((letter, i) => view.setUint8(at + i, letter.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) =>
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true),
  );
  return buffer;
}

/** Seconds of speech in a file made by encodeWav, or null if it is anything else. */
export function readVoiceWav(bytes: Uint8Array): number | null {
  if (bytes.length < 44 || bytes.length > MAX_VOICE_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (text(0) !== "RIFF" || text(8) !== "WAVE" || text(36) !== "data") return null;
  if (view.getUint16(22, true) !== 1 || view.getUint32(24, true) !== VOICE_SAMPLE_RATE) return null;
  return (bytes.length - 44) / 2 / VOICE_SAMPLE_RATE;
}
