import {
  ProviderSubmitError,
  type ProviderJobStatus,
  type VideoProvider,
} from "@/lib/ai/video/providers/types";

/**
 * Moves paid video jobs forward. Safe to run from several places at once
 * (scheduled job, webhook, open page): every step first claims the job in the database.
 *
 * reserving -> queued -> submitting -> submitted -> finalizing -> succeeded | failed
 *
 * The rule that protects your money: a job is sent to a provider at most once.
 * The only exception is a clear "too many requests" answer, where nothing was created.
 */
export type JobState =
  | "reserving"
  | "queued"
  | "submitting"
  | "submitted"
  | "finalizing"
  | "succeeded"
  | "failed";

export type JobProvider = "happywan" | "fal" | "fal-merge" | "fal-sound";

export interface VideoJob {
  id: string;
  kind: "take" | "export" | "sound";
  take_id: string | null;
  export_id: string | null;
  user_id: string;
  provider: JobProvider;
  model: string;
  params: unknown;
  state: JobState;
  provider_job_id: string | null;
  provider_endpoint: string | null;
  reservation_id: string | null;
  estimate_credits: number;
  estimate_usd: number;
  claimed_at: string | null;
  submitted_at: string | null;
  last_checked_at: string | null;
  created_at: string;
}

export type JobPatch = Partial<
  Pick<
    VideoJob,
    | "state"
    | "provider_job_id"
    | "provider_endpoint"
    | "reservation_id"
    | "claimed_at"
    | "submitted_at"
    | "last_checked_at"
  >
> & { available_at?: string; last_error?: string | null; actual_usd?: number };

export interface JobStore {
  /** Atomically move queued jobs to `submitting` within the provider's limit. */
  claimQueued(provider: JobProvider, maxActive: number): Promise<VideoJob[]>;
  /** Update only if the job is still in `from`. False means someone else got there first. */
  transition(id: string, from: JobState, patch: JobPatch): Promise<boolean>;
  /** Submitted jobs not checked since `before`, oldest check first. */
  listDueForCheck(before: string): Promise<VideoJob[]>;
  /** Mark as being checked now, unless someone checked it after `before`. */
  claimCheck(id: string, before: string, now: string): Promise<boolean>;
  listStale(state: JobState, before: string): Promise<VideoJob[]>;
}

export interface EngineDeps {
  store: JobStore;
  provider(id: JobProvider): VideoProvider;
  maxActive(id: JobProvider): number;
  /** Save the video and charge credits. Must be safe to run again after a crash. */
  complete(job: VideoJob, videoUrl: string): Promise<{ actualUsd: number }>;
  /** Give credits back and show the error. Must be safe to run again. */
  fail(job: VideoJob, message: string): Promise<void>;
  /** False when the take or export was deleted while waiting. */
  stillWanted(job: VideoJob): Promise<boolean>;
  now?: () => number;
  log?: (message: string, details: Record<string, unknown>) => void;
}

const MINUTE = 60_000;
export const CHECK_INTERVAL_MS = 15_000;
const THROTTLE_DELAY_MS = MINUTE;
/** Longer than a server function can live, so a stale claim means a crash. */
const STALE_CLAIM_MS = 10 * MINUTE;
/** Alibaba deletes tasks and videos after 24 hours. */
const EXPIRY_MS = 24 * 60 * MINUTE;
const CHECK_CONCURRENCY = 5;

const PROVIDERS: JobProvider[] = ["happywan", "fal", "fal-merge", "fal-sound"];

export function createEngine(deps: EngineDeps) {
  const now = deps.now ?? Date.now;
  const iso = (ms: number) => new Date(ms).toISOString();
  const log = deps.log ?? ((message, details) => console.error(`[video-jobs] ${message}`, details));
  const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

  /** `from` must be a state this process just claimed or a stale one. */
  async function failFrom(job: VideoJob, from: JobState, message: string): Promise<void> {
    if (from !== "finalizing") {
      const claimed = await deps.store.transition(job.id, from, {
        state: "finalizing",
        claimed_at: iso(now()),
        last_error: message,
      });
      if (!claimed) return;
    }
    await deps.fail(job, message);
    await deps.store.transition(job.id, "finalizing", { state: "failed", last_error: message });
  }

  async function saveJobId(job: VideoJob, result: { providerJobId: string; endpoint: string }) {
    const at = iso(now());
    for (let attempt = 0; ; attempt++) {
      try {
        await deps.store.transition(job.id, "submitting", {
          state: "submitted",
          provider_job_id: result.providerJobId,
          provider_endpoint: result.endpoint,
          submitted_at: at,
          last_checked_at: at,
        });
        return;
      } catch (error) {
        if (attempt >= 4) {
          // The one case a person may need: the job is running but we couldn't record its ID.
          log("could not save provider job ID", {
            jobId: job.id,
            provider: job.provider,
            providerJobId: result.providerJobId,
            error: text(error),
          });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 200 * 2 ** attempt));
      }
    }
  }

  async function submit(job: VideoJob): Promise<void> {
    if (!(await deps.stillWanted(job))) {
      await failFrom(job, "submitting", "Cancelled before it started.");
      return;
    }
    let result: { providerJobId: string; endpoint: string };
    try {
      result = await deps.provider(job.provider).submit(job);
    } catch (error) {
      const kind = error instanceof ProviderSubmitError ? error.kind : "ambiguous";
      if (kind === "throttled") {
        await deps.store.transition(job.id, "submitting", {
          state: "queued",
          available_at: iso(now() + THROTTLE_DELAY_MS),
          last_error: text(error),
        });
        return;
      }
      const note =
        kind === "ambiguous"
          ? " It may still be running at the provider, so check there before trying again. Your credits were returned."
          : "";
      await failFrom(job, "submitting", `${text(error)}${note}`);
      return;
    }
    await saveJobId(job, result);
  }

  async function check(job: VideoJob): Promise<void> {
    if (!job.provider_job_id || !job.provider_endpoint) return;
    const expired = now() - Date.parse(job.submitted_at ?? job.created_at) > EXPIRY_MS;

    let status: ProviderJobStatus;
    try {
      status = await deps.provider(job.provider).check(job.provider_endpoint, job.provider_job_id);
    } catch (error) {
      // A failed status check never fails or resubmits the job.
      log("status check failed; will check again", { jobId: job.id, error: text(error) });
      status = { state: "running" };
    }

    if (status.state === "running" || status.state === "unknown") {
      if (expired) await failFrom(job, "submitted", "The provider never finished this job (24 hours).");
      return;
    }
    if (status.state === "failed") {
      await failFrom(job, "submitted", status.error);
      return;
    }

    const claimed = await deps.store.transition(job.id, "submitted", {
      state: "finalizing",
      claimed_at: iso(now()),
    });
    if (!claimed) return;
    try {
      const { actualUsd } = await deps.complete(job, status.videoUrl);
      await deps.store.transition(job.id, "finalizing", {
        state: "succeeded",
        actual_usd: actualUsd,
        last_error: null,
      });
    } catch (error) {
      log("could not save finished video", { jobId: job.id, error: text(error) });
      if (expired || error instanceof UnusableResultError) {
        await failFrom(job, "finalizing", text(error));
      } else {
        await deps.store.transition(job.id, "finalizing", {
          state: "submitted",
          last_error: text(error),
        });
      }
    }
  }

  async function recoverStale(): Promise<void> {
    const cutoff = iso(now() - STALE_CLAIM_MS);
    for (const job of await deps.store.listStale("finalizing", cutoff)) {
      // No provider ID means it was already failing before it ever started.
      if (job.provider_job_id) {
        await deps.store.transition(job.id, "finalizing", { state: "submitted" });
      } else {
        await failFrom(job, "finalizing", "This job stopped before it started. Your credits were returned.");
      }
    }
    for (const job of await deps.store.listStale("submitting", cutoff)) {
      await failFrom(
        job,
        "submitting",
        "The server stopped while sending this job. It may be running at the provider, so check there before trying again. Your credits were returned.",
      );
    }
    for (const job of await deps.store.listStale("reserving", cutoff)) {
      await failFrom(job, "reserving", "This job never started. Please try again.");
    }
    for (const job of await deps.store.listStale("queued", iso(now() - EXPIRY_MS))) {
      await failFrom(job, "queued", "This job waited 24 hours without starting.");
    }
  }

  async function safely(label: string, work: () => Promise<void>) {
    try {
      await work();
    } catch (error) {
      log(`${label} failed`, { error: text(error) });
    }
  }

  return {
    check,
    async run(options: { budgetMs?: number } = {}): Promise<void> {
      const deadline = now() + (options.budgetMs ?? 60_000);
      await safely("recovery", recoverStale);

      const before = iso(now() - CHECK_INTERVAL_MS);
      let due: VideoJob[] = [];
      await safely("listing", async () => {
        due = await deps.store.listDueForCheck(before);
      });
      const worker = async () => {
        while (due.length && now() < deadline) {
          const job = due.shift()!;
          await safely("check", async () => {
            if (await deps.store.claimCheck(job.id, before, iso(now()))) await check(job);
          });
        }
      };
      await Promise.all(Array.from({ length: CHECK_CONCURRENCY }, worker));

      // After checks, so slots freed above are used right away.
      await Promise.all(
        PROVIDERS.map((id) =>
          safely("submit", async () => {
            const jobs = await deps.store.claimQueued(id, deps.maxActive(id));
            await Promise.all(jobs.map((job) => safely("submit job", () => submit(job))));
          }),
        ),
      );
    },
  };
}

/** The provider finished, but the file is wrong. Trying to save it again won't help. */
export class UnusableResultError extends Error {}
