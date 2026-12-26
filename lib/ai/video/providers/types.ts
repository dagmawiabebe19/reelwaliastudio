import type { FilmFinishPlan } from "@/lib/film/sound-plan";

import type { FollowsShot } from "@/lib/production/blocking";
import type { VoiceReference } from "@/lib/production/voices";

export type StoredReference = { label: string; bucket: string; storagePath: string };

/** Everything needed to run a shot later, with no logged-in user. */
export interface TakeJobParams {
  sceneId: string;
  prompt: string;
  references: StoredReference[];
  /** Voice samples of the people who speak. Only HappyWan uses them. */
  voices?: VoiceReference[];
  /** The shot this one carries straight on from. Only HappyWan uses its last frame. */
  follows?: FollowsShot;
  durationSeconds: number;
  resolution: string;
  aspectRatio: "9:16" | "16:9";
  audioMode: "off" | "full" | "ambient";
  /** From an anime show, so the clip is checked as anime. */
  anime?: boolean;
  /** We pay for this one: a customer's clip that our own check turned down, made again. */
  free?: boolean;
}

export interface ExportJobParams {
  /** Score, room sound and colour to add once the clips are joined. */
  finish?: FilmFinishPlan;
  episodeId: string;
  episodeTitle: string;
  clips: Array<{ bucket: string; storagePath: string; durationSeconds: number; hasAudio: boolean }>;
  width: number;
  height: number;
}

export type ProviderJobStatus =
  | { state: "running" }
  /** The provider doesn't recognise the job (yet, or any more). */
  | { state: "unknown" }
  | { state: "succeeded"; videoUrl: string }
  | { state: "failed"; error: string };

export type SubmitFailureKind =
  /** Provider refused it, or it was never sent. Nothing is running. */
  | "rejected"
  /** Too many requests. Nothing is running; safe to try later. */
  | "throttled"
  /** We can't tell whether a job was created. Never resubmit. */
  | "ambiguous";

export class ProviderSubmitError extends Error {
  constructor(
    readonly kind: SubmitFailureKind,
    message: string,
  ) {
    super(message);
    this.name = "ProviderSubmitError";
  }
}

export interface VideoProvider {
  submit(job: {
    id: string;
    model: string;
    params: unknown;
  }): Promise<{ providerJobId: string; endpoint: string }>;
  check(endpoint: string, providerJobId: string): Promise<ProviderJobStatus>;
}
