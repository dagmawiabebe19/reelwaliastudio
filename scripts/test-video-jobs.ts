/** Video job tests. Everything is mocked: no network, no database, no cost. */
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import {
  VIDEO_MODELS,
  clampVideoDuration,
  estimateVideoUsd,
  getVideoModel,
  resolveSceneVideoModel,
} from "@/lib/ai/video/catalog";
import { buildFalTakeRequest, createFalProvider } from "@/lib/ai/video/providers/fal";
import {
  buildHappyWanRequest,
  createHappyWanProvider,
  readHappyWanConfig,
  testHappyWanConnection,
} from "@/lib/ai/video/providers/happywan";
import {
  ProviderSubmitError,
  type ProviderJobStatus,
  type TakeJobParams,
} from "@/lib/ai/video/providers/types";
import { estimateVideoCredits } from "@/lib/credits/pricing";
import { creditsToUsd, ledgerSpendUsd, limitProblem } from "@/lib/credits/spend-math";
import { joinVoice, normalizePlan, parsePlanJson, planCost, splitVoice } from "@/lib/episode-plan/plan";
import { canRetry, decideItem, type RunItem } from "@/lib/episode-runs/decide";
import { nextStep, type MakeStatus } from "@/lib/episode-runs/status";
import { mentionsName } from "@/lib/production/name-match";
import { verifyFalWebhook } from "@/lib/fal/webhook";
import { findExportProblem, probeMp4 } from "@/lib/media/mp4-probe";
import {
  UnusableResultError,
  createEngine,
  type JobState,
  type JobStore,
  type VideoJob,
} from "@/lib/video-jobs/engine";

const MINUTE = 60_000;
const env = { DASHSCOPE_API_KEY: "sk-ws-test", DASHSCOPE_API_HOST: "test.aliyuncs.com" };
const params: TakeJobParams = {
  sceneId: "scene",
  prompt: "Marta opens the door.",
  references: [
    { label: "Marta", bucket: "assets", storagePath: "a.png" },
    { label: "Kitchen", bucket: "assets", storagePath: "b.png" },
  ],
  durationSeconds: 20,
  resolution: "720p",
  aspectRatio: "9:16",
  audioMode: "full",
};

type StoredJob = VideoJob & { available_at: string; last_error?: string | null };

function setup(count: number, options: { maxActive?: number } = {}) {
  const clock = { now: Date.parse("2026-12-23T12:00:00Z") };
  const iso = () => new Date(clock.now).toISOString();
  const jobs: StoredJob[] = Array.from({ length: count }, (_, i) => ({
    id: `job-${i}`,
    kind: "take",
    take_id: `take-${i}`,
    export_id: null,
    user_id: "user",
    provider: "happywan",
    model: "happywan",
    params,
    state: "queued",
    provider_job_id: null,
    provider_endpoint: null,
    reservation_id: `reservation-${i}`,
    estimate_credits: 40,
    estimate_usd: 2,
    claimed_at: null,
    submitted_at: null,
    last_checked_at: null,
    created_at: iso(),
    available_at: iso(),
  }));
  const store: JobStore = {
    async claimQueued(provider, maxActive) {
      const active = jobs.filter(
        (job) => job.provider === provider && ["submitting", "submitted"].includes(job.state),
      ).length;
      const picked = jobs
        .filter((j) => j.provider === provider && j.state === "queued" && j.available_at <= iso())
        .slice(0, Math.max(0, maxActive - active));
      for (const job of picked) Object.assign(job, { state: "submitting", claimed_at: iso() });
      return picked.map((job) => ({ ...job }));
    },
    async transition(id, from, patch) {
      const job = jobs.find((item) => item.id === id && item.state === from);
      if (!job) return false;
      Object.assign(job, patch);
      return true;
    },
    async listDueForCheck(before) {
      return jobs
        .filter((j) => j.state === "submitted" && (!j.last_checked_at || j.last_checked_at < before))
        .map((job) => ({ ...job }));
    },
    async claimCheck(id, before, now) {
      const job = jobs.find((item) => item.id === id && item.state === "submitted");
      if (!job || (job.last_checked_at && job.last_checked_at >= before)) return false;
      job.last_checked_at = now;
      return true;
    },
    async listStale(state: JobState, before) {
      const column = state === "reserving" || state === "queued" ? "created_at" : "claimed_at";
      return jobs
        .filter((job) => job.state === state && (job[column] ?? "") < before && job[column])
        .map((job) => ({ ...job }));
    },
  };
  const calls = { submit: 0, complete: 0, fail: [] as string[] };
  const behavior = {
    submit: async (): Promise<{ providerJobId: string; endpoint: string }> => ({
      providerJobId: `provider-${calls.submit}`,
      endpoint: "happywan",
    }),
    check: async (): Promise<ProviderJobStatus> => ({ state: "running" }),
    complete: async () => ({ actualUsd: 2 }),
    wanted: true,
  };
  const engine = createEngine({
    store,
    provider: () => ({
      submit: async () => {
        calls.submit++;
        return behavior.submit();
      },
      check: async () => behavior.check(),
    }),
    maxActive: () => options.maxActive ?? 5,
    complete: async () => {
      calls.complete++;
      return behavior.complete();
    },
    fail: async (_job, message) => {
      calls.fail.push(message);
    },
    stillWanted: async () => behavior.wanted,
    now: () => clock.now,
    log: () => undefined,
  });
  const later = async (ms: number) => {
    clock.now += ms;
    await engine.run();
  };
  return { jobs, calls, behavior, engine, later };
}

test("a shot is sent once and finishes on a later check", async () => {
  const t = setup(1);
  await t.engine.run();
  assert.equal(t.jobs[0].state, "submitted");
  assert.equal(t.jobs[0].provider_job_id, "provider-1");
  t.behavior.check = async () => ({ state: "succeeded", videoUrl: "https://x/v.mp4" });
  await t.later(MINUTE);
  await t.later(MINUTE);
  assert.equal(t.jobs[0].state, "succeeded");
  assert.deepEqual([t.calls.submit, t.calls.complete, t.calls.fail.length], [1, 1, 0]);
});

test("failed status checks never resubmit or fail the shot", async () => {
  const t = setup(1);
  await t.engine.run();
  t.behavior.check = async () => {
    throw new Error("network down");
  };
  for (let i = 0; i < 30; i++) await t.later(MINUTE);
  assert.equal(t.jobs[0].state, "submitted");
  assert.deepEqual([t.calls.submit, t.calls.fail.length], [1, 0]);
});

test("several runs at once send each shot once", async () => {
  const t = setup(4);
  await Promise.all([t.engine.run(), t.engine.run(), t.engine.run()]);
  assert.equal(t.calls.submit, 4);
});

test("duplicate webhooks finish a shot once", async () => {
  const t = setup(1);
  await t.engine.run();
  t.behavior.check = async () => ({ state: "succeeded", videoUrl: "https://x/v.mp4" });
  await Promise.all([1, 2, 3].map(() => t.engine.check({ ...t.jobs[0] })));
  assert.equal(t.calls.complete, 1);
});

test("the concurrency limit holds", async () => {
  const t = setup(6, { maxActive: 2 });
  await t.engine.run();
  await t.later(MINUTE);
  assert.equal(t.calls.submit, 2);
  t.behavior.check = async () => ({ state: "succeeded", videoUrl: "https://x/v.mp4" });
  await t.later(MINUTE);
  assert.equal(t.calls.submit, 4);
});

test("too many requests waits and tries again", async () => {
  const t = setup(1);
  const ok = t.behavior.submit;
  t.behavior.submit = async () => {
    throw new ProviderSubmitError("throttled", "busy");
  };
  await t.engine.run();
  assert.equal(t.jobs[0].state, "queued");
  t.behavior.submit = ok;
  await t.engine.run();
  assert.equal(t.calls.submit, 1, "must wait first");
  await t.later(2 * MINUTE);
  assert.equal(t.jobs[0].state, "submitted");
});

test("an unclear submit is refunded and never sent again", async () => {
  const t = setup(1);
  t.behavior.submit = async () => {
    throw new ProviderSubmitError("ambiguous", "no answer");
  };
  await t.engine.run();
  await t.later(MINUTE);
  await t.later(20 * MINUTE);
  assert.equal(t.jobs[0].state, "failed");
  assert.equal(t.calls.submit, 1);
  assert.equal(t.calls.fail.length, 1);
  assert.match(t.calls.fail[0], /may still be running/);
});

test("a crash while sending is refunded, not resent", async () => {
  const t = setup(1);
  Object.assign(t.jobs[0], { state: "submitting", claimed_at: t.jobs[0].created_at });
  await t.later(11 * MINUTE);
  assert.equal(t.jobs[0].state, "failed");
  assert.deepEqual([t.calls.submit, t.calls.fail.length], [0, 1]);
});

test("a crash while saving is finished later", async () => {
  const t = setup(1);
  await t.engine.run();
  Object.assign(t.jobs[0], { state: "finalizing", claimed_at: t.jobs[0].created_at });
  t.behavior.check = async () => ({ state: "succeeded", videoUrl: "https://x/v.mp4" });
  await t.later(11 * MINUTE);
  assert.equal(t.jobs[0].state, "succeeded");
  assert.equal(t.calls.submit, 1);
});

test("a storage problem is retried; an unusable film is not", async () => {
  const t = setup(1);
  await t.engine.run();
  t.behavior.check = async () => ({ state: "succeeded", videoUrl: "https://x/v.mp4" });
  t.behavior.complete = async () => {
    throw new Error("storage down");
  };
  await t.later(MINUTE);
  assert.equal(t.jobs[0].state, "submitted");
  t.behavior.complete = async () => {
    throw new UnusableResultError("wrong size");
  };
  await t.later(MINUTE);
  assert.equal(t.jobs[0].state, "failed");
  assert.deepEqual(t.calls.fail, ["wrong size"]);
});

test("provider failures and deleted takes give credits back", async () => {
  const failed = setup(1);
  await failed.engine.run();
  failed.behavior.check = async () => ({ state: "failed", error: "blocked" });
  await failed.later(MINUTE);
  assert.deepEqual(failed.calls.fail, ["blocked"]);

  const deleted = setup(1);
  deleted.behavior.wanted = false;
  await deleted.engine.run();
  assert.deepEqual([deleted.calls.submit, deleted.calls.fail.length], [0, 1]);
});

test("a job nobody finished ends after 24 hours", async () => {
  const t = setup(1);
  await t.engine.run();
  await t.later(25 * 60 * MINUTE);
  assert.equal(t.jobs[0].state, "failed");
});

test("HappyWan setup errors", () => {
  assert.throws(() => readHappyWanConfig({}), /not set up/);
  assert.throws(() => readHappyWanConfig({ ...env, DASHSCOPE_API_KEY: "sk-sp-x" }), /plan key/);
  assert.throws(
    () => readHappyWanConfig({ ...env, DASHSCOPE_API_HOST: "https://test.aliyuncs.com" }),
    /only the Alibaba hostname/,
  );
});

test("HappyWan request always sets size, shape and length", () => {
  const body = buildHappyWanRequest(params, ["https://x/1", "https://x/2"]);
  assert.equal(body.model, "happywan");
  assert.equal(body.parameters.resolution, "720P");
  assert.equal(body.parameters.ratio, "9:16");
  assert.equal(body.parameters.duration, 20);
  assert.match(body.input.prompt, /^Image 1 is Marta; Image 2 is Kitchen\. /);
  assert.deepEqual(body.input.media.map((item) => item.url), ["https://x/1", "https://x/2"]);
});

test("HappyWan answers map to the right action", async () => {
  const submitWith = (status: number, body: unknown) =>
    createHappyWanProvider({
      env,
      signUrl: async () => "https://x/1",
      fetch: async () => new Response(JSON.stringify(body), { status }),
    }).submit({ id: "1", model: "happywan", params });
  assert.equal((await submitWith(200, { output: { task_id: "t1" } })).providerJobId, "t1");
  const kinds: Array<[number, string]> = [
    [429, "throttled"],
    [500, "ambiguous"],
    [403, "rejected"],
    [400, "rejected"],
    [200, "ambiguous"],
  ];
  for (const [status, kind] of kinds) {
    await assert.rejects(
      submitWith(status, {}),
      (error: ProviderSubmitError) => error.kind === kind,
      `HTTP ${status}`,
    );
  }
  await assert.rejects(submitWith(403, {}), /Turn on the "happywan" model/);
});

test("connection test", async () => {
  const run = (status: number, body: unknown) =>
    testHappyWanConnection({
      env,
      fetch: async () => new Response(JSON.stringify(body), { status }),
    });
  const good = await run(200, { output: { task_status: "UNKNOWN" } });
  assert.equal(good.ok, true);
  assert.match(good.message, /does not prove/);
  assert.match((await run(401, {})).message, /key or host is wrong/);
});

test("fal submit is sent once even when it fails", async () => {
  process.env.FAL_KEY = "test";
  let calls = 0;
  const provider = createFalProvider({
    uploadImage: async () => "https://x/1",
    signUrl: async () => "https://x/1",
    webhookUrl: () => "https://studio.test/api/webhooks/fal",
    fetch: async (url) => {
      calls++;
      assert.match(String(url), /fal_webhook=/);
      return new Response("{}", { status: 503 });
    },
  });
  await assert.rejects(provider.submit({ id: "1", model: "seedance-2.5", params }));
  assert.equal(calls, 1);
});

test("fal requests per model", () => {
  const request = (id: string, extra: Partial<TakeJobParams> = {}) =>
    buildFalTakeRequest(id, { ...params, ...extra }, ["https://x/1"]);
  assert.equal(request("seedance-2.5").endpoint, "bytedance/seedance-2.5/reference-to-video");
  assert.equal(request("seedance-2.5").input.duration, "20");
  assert.equal(request("kling-4").input.duration, 20);
  assert.match(String(request("seedance").input.prompt), /^@Image1 for Marta/);
  assert.notEqual(request("seedance").endpoint, request("seedance", { resolution: "480p" }).endpoint);
});

test("prices and limits", () => {
  const usd = (resolution: string, extra = {}) =>
    estimateVideoUsd({ modelId: "happywan", resolution, durationSeconds: 5, ...extra });
  assert.equal(usd("480p"), 0.25);
  assert.equal(usd("720p"), 0.5);
  assert.equal(usd("1080p"), 1);
  assert.equal(usd("720p", { referenceVideoSeconds: 5 }), 1);
  assert.throws(() => estimateVideoUsd({ modelId: "nope", resolution: "720p", durationSeconds: 5 }));
  assert.equal(
    estimateVideoCredits({ modelId: "happywan", resolution: "720p", durationSeconds: 5 }),
    10,
  );
  assert.equal(resolveSceneVideoModel(null).id, "happywan");
  assert.equal(clampVideoDuration(getVideoModel("happywan")!, 60), 45);
  assert.equal(clampVideoDuration(getVideoModel("seedance")!, 60), 12);
  assert.equal(getVideoModel("seedance")!.maxReferenceImages, 9);
  for (const model of VIDEO_MODELS) {
    assert.ok(model.usdPerSecond[model.draftResolution], `${model.id} draft price`);
    assert.ok(model.usdPerSecond[model.finalResolution], `${model.id} final price`);
  }
});

test("fal webhook signatures", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const keys = [publicKey.export({ format: "jwk" }) as { x?: string }];
  const body = '{"request_id":"r1"}';
  const hash = createHash("sha256").update(body).digest("hex");
  const headers = new Headers({
    "x-fal-webhook-request-id": "r1",
    "x-fal-webhook-user-id": "u1",
    "x-fal-webhook-timestamp": "1000",
    "x-fal-webhook-signature": sign(
      null,
      Buffer.from(["r1", "u1", "1000", hash].join("\n")),
      privateKey,
    ).toString("hex"),
  });
  assert.equal(await verifyFalWebhook(headers, body, { keys, nowSeconds: 1010 }), true);
  assert.equal(await verifyFalWebhook(headers, `${body} `, { keys, nowSeconds: 1010 }), false);
  assert.equal(await verifyFalWebhook(headers, body, { keys, nowSeconds: 2000 }), false);
  assert.equal(await verifyFalWebhook(new Headers(), body, { keys, nowSeconds: 1010 }), false);
});

function box(type: string, ...content: Buffer[]): Buffer {
  const body = Buffer.concat(content);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
}

function fakeMp4(seconds: number, width: number, height: number, sound: boolean): Buffer {
  const time = Buffer.alloc(24);
  time.writeUInt32BE(1000, 12);
  time.writeUInt32BE(seconds * 1000, 16);
  const handler = (kind: string) => {
    const data = Buffer.alloc(24);
    data.write(kind, 8, "latin1");
    return box("hdlr", data);
  };
  const tkhd = Buffer.alloc(84);
  tkhd.writeUInt32BE(width * 65536, 76);
  tkhd.writeUInt32BE(height * 65536, 80);
  const tracks = [box("trak", box("tkhd", tkhd), box("mdia", box("mdhd", time), handler("vide")))];
  if (sound) tracks.push(box("trak", box("mdia", box("mdhd", time), handler("soun"))));
  return Buffer.concat([
    box("ftyp", Buffer.from("isom")),
    box("moov", box("mvhd", time), ...tracks),
  ]);
}

test("film checks catch wrong length, size and lost sound", () => {
  const expected = {
    width: 720,
    height: 1280,
    clips: [
      { durationSeconds: 10, hasAudio: true },
      { durationSeconds: 5, hasAudio: true },
    ],
  };
  const problem = (seconds: number, width: number, height: number, sound: boolean) =>
    findExportProblem(probeMp4(fakeMp4(seconds, width, height, sound)), expected);
  assert.equal(problem(15, 720, 1280, true), null);
  assert.match(problem(10, 720, 1280, true)!, /add up to 15/);
  assert.match(problem(15, 1280, 720, true)!, /instead of 720x1280/);
  assert.match(problem(15, 720, 1280, false)!, /lost its sound/);
  assert.match(findExportProblem(probeMp4(Buffer.from("not a video")), expected)!, /no readable/);
});

test("make episode retries once, only after a clear failure", () => {
  const item: RunItem = { sceneId: "s", title: "Shot 1", takeId: "t", retried: false };
  const pending = { status: "pending", error_message: null };
  const failed = { state: "failed", last_error: "Internal error" };
  assert.equal(decideItem(item, { ...pending, status: "ready" }, null).state, "ready");
  assert.equal(decideItem(item, pending, { state: "running", last_error: null }).state, "waiting");
  assert.equal(decideItem(item, pending, failed).state, "retry");
  assert.equal(decideItem({ ...item, retried: true }, pending, failed).state, "failed");
  assert.equal(decideItem(item, null, null).state, "failed");
  for (const error of ["It may still be running", "Content policy", "Access denied", "Not enough credits"]) {
    assert.equal(canRetry(error), false, error);
  }
});

test("spending counts charges and holds, not refunds, and limits stop work", () => {
  const row = (type: string, amount: number, id: string) => ({ type, amount, reservation_id: id });
  const spent = ledgerSpendUsd([
    row("reservation", -300, "a"),
    row("commit", -200, "a"),
    row("refund", 100, "a"),
    row("reservation", -100, "b"),
    row("refund", 100, "b"),
    row("reservation", -50, "c"),
  ]);
  assert.equal(spent, creditsToUsd(250));
  const limits = { perEpisodeUsd: 12, perMonthUsd: 100 };
  assert.equal(limitProblem({ addUsd: 6, monthUsd: 94, episodeUsd: 6, limits }), null);
  assert.match(limitProblem({ addUsd: 7, monthUsd: 0, episodeUsd: 6, limits })!, /\$12\.00 limit/);
  assert.match(limitProblem({ addUsd: 7, monthUsd: 94, limits })!, /\$100\.00 limit/);
});

test("episode plans are cleaned, reuse known cast and are priced", () => {
  const known = { people: ["Sara"], places: [] };
  const plan = normalizePlan(
    parsePlanJson(`Here it is:\n\`\`\`json\n${JSON.stringify({
      title: "The Ring",
      cast: [
        { name: "sara", description: "", voice: "" },
        { name: "Al", description: "Tall", voice: "Low" },
        { name: "Nobody", description: "Never appears" },
      ],
      places: [{ name: "Garage", description: "Dark" }],
      shots: [
        { title: "Find", prompt: "Sara also looks in the car.", seconds: 99, people: ["Sara", "Al"], place: "Garage" },
        { prompt: "Sara leaves.", seconds: 1, people: ["Sara"], place: "Garage" },
      ],
    })}\n\`\`\``),
    known,
  );
  assert.deepEqual(plan.cast.map((p) => p.name), ["Sara", "Al"]);
  assert.deepEqual(plan.shots.map((s) => s.seconds), [20, 5]);
  assert.ok(mentionsName(plan.shots[0].prompt, "Al") && mentionsName(plan.shots[1].prompt, "Garage"));
  const cost = planCost(plan, known, { videoPerSecond: 0.1, perPicture: 0.165 });
  assert.equal(cost.pictureCount, 7);
  assert.ok(Math.abs(cost.total - (2.5 + 7 * 0.165)) < 1e-9);
  assert.throws(() => normalizePlan({ shots: [] }, known), /no shots/);
  assert.throws(() => parsePlanJson("sorry"), /unreadable/);
  assert.deepEqual(splitVoice(joinVoice(plan.cast[1])), { look: "Tall", voice: "Low" });
  assert.equal(mentionsName("Sara also looks", "Al"), false);
});

test("the episode page shows one next step", () => {
  const base: MakeStatus = {
    run: null, joining: false, joinError: null, film: null, shots: 2, finished: 0, running: 0,
    seconds: 20, costUsd: 2, problems: [], pictures: { costUsd: 0, items: [] },
    month: { usedUsd: 0, limitUsd: 100 },
  };
  const film = { id: "f", watchUrl: "", downloadUrl: "", outdated: false };
  const picture = { name: "Al", kind: "person" as const, busy: false, failed: null };
  assert.equal(nextStep({ ...base, shots: 0 }), "empty");
  assert.equal(nextStep({ ...base, pictures: { costUsd: 1, items: [picture] } }), "pictures");
  assert.equal(nextStep(base), "make");
  assert.equal(nextStep({ ...base, run: { status: "making", message: null, createdAt: "" } }), "making");
  assert.equal(nextStep({ ...base, finished: 2, film }), "done");
  assert.equal(nextStep({ ...base, finished: 2, film: { ...film, outdated: true } }), "update");
});
