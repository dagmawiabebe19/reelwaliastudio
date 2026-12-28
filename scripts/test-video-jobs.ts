/** Video job tests. Everything is mocked: no network, no database, no cost. */
import { readFileSync } from "node:fs";
import { cardSeconds, fitPieces } from "@/lib/ads/cut";
import { drawEndCard } from "@/lib/ads/end-card";
import { readPicture } from "@/lib/ads/picture";
import { adCost, adProblems, applyAdReview, canFit, fitSeconds, normalizeAdPlan, readAdAnswer } from "@/lib/ads/plan";
import { AD_SCHEMA } from "@/lib/ads/prompts";
import { adFileName, isAd } from "@/lib/ads/settings";
import { systemFor } from "@/lib/film/exec-note";
import { ANIME_HOLD_SECONDS, ANIME_PICTURE, ANIME_REFERENCE_STYLE, animePicturePrompt, animeShotPrompt, isAnimeShow } from "@/lib/production/anime";
import { sheetAnglePrompt } from "@/lib/production/prompts";
import { DEFAULT_REFERENCE_STYLE } from "@/lib/production/reference-style";
import { readFont } from "@/lib/artwork/font";
import { ART_USD, artFileName, artUsd, bannerPrompt, fitTitle, posterPrompt, readArtRequest, TITLE_BOX } from "@/lib/artwork/rules";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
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
import { chargedUsd, creditsToUsd, ledgerSpendUsd, limitProblem } from "@/lib/credits/spend-math";
import {
  applyReview,
  fitEpisode,
  cheesyLines,
  finishPrompt,
  joinVoice,
  normalizePlan,
  parsePlanJson,
  PLAN_SCHEMA,
  planCost,
  splitVoice,
  spokenWords,
  storyProblems,
} from "@/lib/episode-plan/plan";
import { cleanShowTitle, isHiddenShow, toBible } from "@/lib/episode-plan/series";
import Stripe from "stripe";
import { handleStripeEvent, type PurchaseStore } from "@/lib/billing/webhook";
import { CREDIT_PACKS } from "@/lib/credits/packs";
import { formatPrice, priceApproved, priceIn } from "@/lib/credits/price";
import { picturesPrice } from "@/lib/episode-plan/picture-price";
import { joinPages, writingPrice } from "@/lib/episode-plan/screenplay";
import { keepFirst, readReview, remakeAllowanceUsd, reviewClip, type ClipCheck } from "@/lib/film/clip-review";
import { ffmpeg, withTempFolder } from "@/lib/film/ffmpeg";
import { EDIT_USD, editSystem, frameStep, readEdit, readFootage, sameTakes, type Footage } from "@/lib/film/edit-rules";
import { placeClips } from "@/lib/film/edit";
import { renderEdit } from "@/lib/film/render-edit";
import { faultArgs, finalArgs, footageArgs, inspectArgs, loudnessArgs, musicCut, readInspection, readLoudness, readStillTimes, stillsArgs } from "@/lib/film/ffmpeg-args";
import { mixFilm } from "@/lib/film/mix";
import { currentVersions, sceneKey } from "@/lib/production/scene-versions";
import { planAfterEdit, planFilmFinish, sameTiming, soundUsd } from "@/lib/film/sound-plan";
import { canRetry, decideItem, keepOldVersion, keptMessage, type RunItem } from "@/lib/episode-runs/decide";
import { adWords, nextStep, type MakeStatus } from "@/lib/episode-runs/status";
import { buildCharacterHeadshotPrompt } from "@/lib/production/headshot-prompt";
import { buildQwenImageRequest, createPacer, qwenImageUrl } from "@/lib/ai/image/qwen-request";
import { pickOutfits } from "@/lib/production/pick-outfit";
import { encodeWav, readVoiceWav, trimVoice, voicesForShot, VOICE_SAMPLE_RATE } from "@/lib/production/voices";
import {
  clipSecond, findMoment, frameTimes, guessTarget, nextMusicDb, placeShots, priceWasShown, readExecNotes, readFilmFaults, REVIEW_USD, shotAt,
  shotCorrection, sortNotes, timecode, type ReviewNote,
} from "@/lib/review/rules";
import { pickLessons, readLessons, teaches, type Lesson } from "@/lib/review/learn-rules";
import { pickFinished, showZipName } from "@/lib/export/finished";
import { episodeFileName, episodeName } from "@/lib/export/names";
import { crc32, zipBlob } from "@/lib/export/zip";
import {
  blockingOf, continuesShot, HELD_UNTIL, lastFrameArgs, linkStep, writeBlocking,
} from "@/lib/production/blocking";
import { mentionsName } from "@/lib/production/name-match";
import { APPROACHES_SYSTEM, COMPARE_SYSTEM, CRITIC_SYSTEM, LINES_SYSTEM, PICK_SYSTEM, READERS_SYSTEM, STORY_SYSTEM, VIEWER_SYSTEM } from "@/lib/writer/prompts";
import { isBetter, onScreen, openProblems, passes, shuffled, tableRead, toApproaches, toScriptTest } from "@/lib/writer/screen";
import { pastEpisodes, STORY_SCHEMA, storyGaps, storyOutline, toReaderNotes, toStory } from "@/lib/writer/story";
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

test("each person wears only the outfit the shot names", () => {
  const sheet = (id: string, person: string, name: string, created_at: string) => ({
    id, name, created_at, character_id: person, character: { name: person }, costume: { name },
  });
  const all = [
    sheet("a1", "Adrian", "Adrian — Hotel Civvies", "1"),
    sheet("a2", "Adrian", "Adrian — Captain Uniform", "2"),
    sheet("m1", "Mia", "Mia — Red Dress Hero v2", "3"),
    sheet("m2", "Mia", "Mia — FA Uniform", "1"),
  ];
  const pick = (prompt: string) => pickOutfits(prompt, all).map((item) => item.id);
  assert.deepEqual(pick("Mia walks in. Sheets: @Mia — FA Uniform, @Adrian — Captain."), ["a2", "m2"]);
  assert.deepEqual(pick("Hotel room at night. Mia in a red dress, Adrian beside her."), ["a1", "m1"]);
  assert.deepEqual(pick("Mia and Adrian talk."), ["a2", "m1"]);
});

test("voice samples go only to people who speak, and only their sound is copied", () => {
  const assets = { bucket: "audio", storage_path: "v.wav", media_type: "audio" };
  const cast = [
    { id: "1", kind: "character", name: "Amani", character_id: null, assets: null },
    { id: "2", kind: "voice", name: "Amani voice", character_id: "1", assets },
    { id: "3", kind: "voice", name: "Old note", character_id: "1", assets: null },
  ];
  assert.deepEqual(voicesForShot("Amani waits.", cast), []);
  assert.deepEqual(voicesForShot('Zuri says "Go."', cast), []);
  const voices = voicesForShot('Amani says "Who are you?"', cast);
  assert.deepEqual(voices, [{ name: "Amani", bucket: "audio", storagePath: "v.wav" }]);
  const body = buildHappyWanRequest({ ...params, voices }, ["https://x/1"], ["https://x/v"]);
  assert.deepEqual(body.input.media.map((item) => item.type), ["reference_image", "reference_audio"]);
  assert.match(body.input.prompt, /Use Audio 1 only for Amani's voice/);

  const rate = VOICE_SAMPLE_RATE;
  const sound = new Float32Array(rate * 15).map((_, i) => (i < rate ? 0 : Math.sin(i / 20) * 0.5));
  assert.equal(readVoiceWav(new Uint8Array(encodeWav(trimVoice(sound, rate), rate))), 10);
  assert.throws(() => trimVoice(new Float32Array(rate * 5), rate), /silent/);
  assert.throws(() => trimVoice(sound.slice(0, rate * 3), rate), /at least 3 seconds/);
  assert.equal(readVoiceWav(new Uint8Array(100)), null);
});

test("Qwen angle pictures stay in the cheap size and under five a minute", () => {
  const { body, width, height } = buildQwenImageRequest({
    prompt: "p", refImageUrls: ["a", "b", "c", "d"], aspectRatio: "9:16",
  });
  assert.ok(width * height <= 2_250_000);
  assert.deepEqual(body.input.messages[0].content, [{ image: "a" }, { image: "b" }, { image: "c" }, { text: "p" }]);
  assert.throws(() => qwenImageUrl(429, { code: "Throttling" }), /429, Throttling/);
  assert.equal(qwenImageUrl(200, { output: { choices: [{ message: { content: [{ image: "u" }] } }] } }), "u");

  let now = 0;
  const pace = createPacer({ perMinute: 5, maxWaitMs: 125_000, now: () => now });
  const waits = Array.from({ length: 16 }, () => pace());
  assert.deepEqual(waits, [...Array(5).fill(0), ...Array(5).fill(61_000), ...Array(5).fill(122_000), null]);
  now = 200_000;
  assert.equal(pace(), 0);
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
    8,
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
  // Holds from before the price change were sold at 2x.
  assert.equal(spent, creditsToUsd(250, 2));
  const now = { type: "reservation", amount: -160, reservation_id: "d", metadata: { markup: 1.6 } };
  assert.equal(ledgerSpendUsd([now]), 10);
  assert.equal(ledgerSpendUsd([now, row("commit", -80, "d")]), 5);
  // Held last month, charged this month.
  assert.equal(ledgerSpendUsd([row("commit", -160, "e")]), 10);
  const day = { created_at: "2026-12-24T00:00:00Z" };
  const ledger = [{ ...now, ...day }, { ...row("commit", -160, "d"), ...day }, { ...row("reservation", -200, "a"), ...day }, { ...row("commit", -200, "a"), created_at: "2026-01-01T00:00:00Z" }];
  assert.equal(chargedUsd(ledger), 20);
  assert.equal(chargedUsd(ledger, Date.parse("2026-12-01T00:00:00Z")), 10);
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
  const cost = planCost(plan, known, { videoPerSecond: 0.1, perPicture: 0.165, perAngle: 0.046 });
  assert.equal(cost.pictureCount, 7);
  assert.ok(Math.abs(cost.total - (2.5 + 2 * 0.165 + 5 * 0.046 + 25 * 0.0108 + 2 * 0.03 + EDIT_USD + REVIEW_USD)) < 1e-9);
  assert.throws(() => normalizePlan({ shots: [] }, known), /no shots/);
  assert.throws(() => parsePlanJson("sorry"), /unreadable/);
  assert.deepEqual(splitVoice(joinVoice(plan.cast[1])), { look: "Tall", wardrobe: "", voice: "Low" });
  assert.equal(mentionsName("Sara also looks", "Al"), false);
});

test("the picture model gets the whole look of a person", () => {
  const prompt = buildCharacterHeadshotPrompt(
    "Kenyan man, 36, very dark skin, strong square jaw, close-cropped hair, short neat beard.\nWears: Charcoal suit\nVoice: Deep baritone",
  );
  for (const part of ["Kenyan man, 36", "very dark skin", "square jaw", "close-cropped hair", "short neat beard"]) assert.ok(prompt.includes(part), part);
  assert.ok(!/Charcoal|baritone|painterly/.test(prompt));
});

test("the episode page shows one next step", () => {
  const base: MakeStatus = {
    version: "",
    run: null, joining: false, finishing: null, remakeCost: 0, freeRemakes: false,
    checks: { checking: 0, done: 0, remaking: [], notes: [] }, joinError: null, film: null, review: null, shots: 2, finished: 0, running: 0,
    seconds: 20, cost: 2, problems: [], pictures: { cost: 0, items: [] },
  };
  const film = { id: "f", watchUrl: "", downloadUrl: "", outdated: false, note: null };
  const picture = { name: "Al", kind: "person" as const, busy: false, failed: null };
  assert.equal(nextStep({ ...base, shots: 0 }), "empty");
  assert.equal(nextStep({ ...base, pictures: { cost: 1, items: [picture] } }), "pictures");
  assert.equal(nextStep(base), "make");
  assert.equal(nextStep({ ...base, run: { status: "making", message: null, createdAt: "" } }), "making");
  assert.equal(nextStep({ ...base, finished: 2, film }), "done");
  const review = { exec: "checking" as const, execCost: 0.25, musicCutDb: 0, edit: null, notes: [], redo: null };
  assert.equal(nextStep({ ...base, finished: 2, film, review }), "noting");
  assert.equal(nextStep({ ...base, finished: 2, film, review: { ...review, exec: "done" } }), "done");
  assert.equal(nextStep({ ...base, finished: 2, film: { ...film, outdated: true } }), "update");
});

test("the answer shape is strict and an empty edit keeps the writer's hook", () => {
  type Node = { type: string; additionalProperties?: boolean; required?: string[]; properties?: Record<string, Node>; items?: Node };
  const walk = (node: Node): void => {
    if (node.type === "object") {
      assert.equal(node.additionalProperties, false);
      assert.deepEqual(node.required, Object.keys(node.properties!));
      Object.values(node.properties!).forEach(walk);
    }
    if (node.type === "array") walk(node.items!);
  };
  walk(PLAN_SCHEMA as unknown as Node);
  const plan = storyPlan();
  plan.adaptation = { hook: "A ring", cliffhanger: "Whose?", kept: ["Sara"], changed: ["Faster"] };
  const { plan: next } = applyReview(
    plan,
    {
      fixes: ["Tighter"],
      adaptation: { hook: "", cliffhanger: "Who is there?", kept: [], changed: [] },
      shots: [{ ...plan.shots[0], number: 1, title: "New" }],
    },
    { people: [], places: [] },
  );
  assert.equal(next.shots[0].title, "New");
  assert.deepEqual(next.adaptation, { ...plan.adaptation, cliffhanger: "Who is there?" });
});

const storyPlan = () =>
  normalizePlan(
    {
      showTitle: "The Ring",
      title: "Found",
      cast: [{ name: "Sara", description: "30s", wardrobe: "a red silk dress", voice: "low" }],
      places: [{ name: "Garage", description: "dark" }, { name: "Kitchen", description: "bright" }],
      bible: { synopsis: " A maid finds\n a ring. ", look: "Handheld, amber light", grade: "nonsense", outline: [{ title: "Found", logline: "x" }, {}] },
      adaptation: { hook: "A ring", kept: ["the ring", 5] },
      shots: [
        { beat: "hook", title: "A", prompt: "Sara in the Garage finds a ring.", seconds: 20, people: ["Sara"], place: "Garage" },
        { beat: "rising", title: "B", prompt: 'Sara in the Kitchen says "one two three".', seconds: 20, people: ["Sara"], place: "Kitchen" },
        { beat: "wrong", title: "C", prompt: "Sara in the Garage waits.", seconds: 10, people: ["Sara"], place: "Garage" },
      ],
    },
    { people: [], places: [] },
  );

test("a story keeps its look, clothes and beats, and weak spots are found", () => {
  const plan = storyPlan();
  assert.equal(plan.bible.grade, "natural");
  assert.equal(plan.bible.outline.length, 1);
  assert.equal(plan.bible.synopsis, "A maid finds a ring.");
  assert.equal(toBible(JSON.parse(JSON.stringify(plan.bible))).synopsis, "A maid finds a ring.");
  assert.equal(toBible(null).synopsis, "");
  assert.equal(cleanShowTitle("  Westlands\n 2 "), "Westlands 2");
  assert.equal(cleanShowTitle("   "), "");
  assert.equal(cleanShowTitle("a".repeat(500)).length, 120);
  assert.equal(isHiddenShow({ bible: null }), false);
  assert.equal(isHiddenShow({ bible: { hidden: "true" } }), false);
  assert.equal(isHiddenShow({ bible: toBible({ ...plan.bible, hidden: true }) }), true, "hiding survives a later save");
  assert.equal(isHiddenShow({ bible: toBible({ hidden: false }) }), false);
  assert.deepEqual(plan.adaptation.kept, ["the ring"]);
  assert.equal(spokenWords(plan.shots[1].prompt), 3);
  const problems = storyProblems(plan).join("\n");
  assert.match(problems, /50 seconds/);
  assert.match(problems, /not marked as the ending/);
  assert.match(problems, /goes back to Garage/);
  assert.deepEqual(splitVoice(joinVoice(plan.cast[0])), { look: "30s", wardrobe: "a red silk dress", voice: "low" });
  const clothes = new Map([["Sara", "a red silk dress"]]);
  const once = finishPrompt(plan.shots[0], clothes, plan.bible.look);
  assert.match(once, /Sara wears a red silk dress\nLook: Handheld, amber light$/);
  assert.equal(finishPrompt({ prompt: once }, clothes, plan.bible.look), once);
});

test("the story editor changes only the shots it names and can't add people", () => {
  const plan = storyPlan();
  const known = { people: [], places: [] };
  const fixed = applyReview(
    plan,
    {
      fixes: ["Ends on a question now."],
      adaptation: { cliffhanger: "Who is at the door?" },
      shots: [
        { number: 3, beat: "cliffhanger", prompt: "Sara in the Garage hears a knock." },
        { number: 1, prompt: "Bob arrives.", people: ["Bob"] },
        { number: 9, prompt: "Extra." },
      ],
    },
    known,
  );
  assert.deepEqual(fixed.plan.shots.slice(0, 2), plan.shots.slice(0, 2));
  assert.equal(fixed.plan.shots[2].beat, "cliffhanger");
  assert.equal(fixed.plan.shots[2].seconds, 10);
  assert.equal(fixed.plan.adaptation.hook, "A ring");
  assert.equal(fixed.plan.adaptation.cliffhanger, "Who is at the door?");
  assert.equal(fixed.fixes.length, 1);
  assert.deepEqual(applyReview(plan, { fixes: ["Nothing"], shots: [] }, known), { plan, fixes: [] });
  assert.deepEqual(applyReview(plan, null, known).plan, plan);
});

test("a screenplay is cleaned, and scans and huge files are refused", () => {
  const page = "INT. GARAGE - NIGHT\n\nSara opens the glovebox and finds the ring.\n\nSARA\nWhose is this?\n";
  const script = joinPages("The Ring.pdf", [page + "1.\n", page + "2.\n"]);
  assert.equal(script.pages, 2);
  assert.match(script.text, /^INT\. GARAGE/);
  assert.doesNotMatch(script.text, /^\d+\.$/m);
  assert.throws(() => joinPages("scan.pdf", ["", " ", ""]), /scan/);
  assert.throws(() => joinPages("long.pdf", ["word ".repeat(70_000)]), /too long/);
  assert.match(writingPrice(0), /\$1\.50 to \$3\.60/);
  assert.match(writingPrice(0, "usd", "story"), /\$0\.60 to \$1\.50/);
  // The story and the script each read the screenplay once in full and once from the cache.
  assert.match(writingPrice(180_000), /\$2\.\d\d to \$4\.\d\d with this script/);
});

test("a weak clip is made again once, within the approved amount", () => {
  const now = Date.parse("2026-12-23T12:00:00Z");
  const at = (minutes: number) => new Date(now - minutes * MINUTE).toISOString();
  const check = (patch: Partial<ClipCheck>): ClipCheck => ({
    take_id: "t", status: "done", serious: false, problems: [], fix: null, created_at: at(1), ...patch,
  });
  const base = { readyAt: at(1), now, remade: false, allowanceLeftUsd: 2, clipUsd: 2 };
  const bad = check({ serious: true, problems: ["Wrong face."] });
  assert.equal(reviewClip({ ...base, check: null }), "wait");
  assert.equal(reviewClip({ ...base, check: null, readyAt: at(16) }), "accept");
  assert.equal(reviewClip({ ...base, check: check({ status: "checking", created_at: at(11) }) }), "accept");
  assert.equal(reviewClip({ ...base, check: check({}) }), "accept");
  assert.equal(reviewClip({ ...base, check: bad }), "remake");
  assert.equal(reviewClip({ ...base, check: bad, remade: true }), "accept");
  assert.equal(reviewClip({ ...base, check: bad, allowanceLeftUsd: 1 }), "accept");
  assert.equal(keepFirst(check({ problems: ["Small."] }), bad), true);
  assert.equal(keepFirst(bad, check({})), false);
  assert.equal(remakeAllowanceUsd([]), 0);
  assert.equal(remakeAllowanceUsd([1, 1, 1]), 1);
  assert.equal(remakeAllowanceUsd(Array(8).fill(1)), 2);
  assert.equal(readReview('{"serious": true, "problems": []}').serious, false);
});

test("one score runs under the whole episode and room sound follows the places", () => {
  const plan = planFilmFinish({
    title: "Found", logline: null, grade: "moody", music: "", sound: "",
    places: [{ name: "Garage", description: "dark" }, { name: "Kitchen", description: null }],
    clips: [
      { title: "A", prompt: "In the Garage.", seconds: 10 },
      { title: "B", prompt: "Still in the Garage.", seconds: 15 },
      { title: "C", prompt: "The Kitchen.", seconds: 20 },
    ],
  });
  assert.deepEqual(
    plan.cues.map((cue) => [cue.role, cue.startSeconds, cue.seconds]),
    [["music", 0, 45], ["ambience", 0, 25], ["ambience", 25, 20]],
  );
  assert.ok(Math.abs(soundUsd(60) - 0.648) < 1e-9);
  assert.equal(sameTiming([10, 15], [10.1, 15]), true);
  assert.equal(sameTiming([10, 15], [12, 15]), false);
});

test("the real video editor mixes, grades and measures a film", async () => {
  await withTempFolder(async (folder) => {
    const file = (name: string) => path.join(folder, name);
    const tone = (hz: number, seconds: number, volume: number) =>
      ["-f", "lavfi", "-i", `sine=f=${hz}:d=${seconds}:r=48000,volume=${volume}`];
    await ffmpeg([
      "-y", "-f", "lavfi", "-i", "testsrc2=s=720x1280:r=24:d=6", ...tone(300, 6, 0.6),
      "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", file("film.mp4"),
    ]);
    await ffmpeg(["-y", ...tone(600, 6, 0.8), file("music.wav")]);
    await ffmpeg(["-y", ...tone(90, 3, 0.8), file("room.wav")]);
    const { file: final, musicCutDb } = await mixFilm({
      folder,
      film: file("film.mp4"),
      tracks: [
        { file: file("music.wav"), role: "music", startSeconds: 0, seconds: 6 },
        { file: file("room.wav"), role: "ambience", startSeconds: 3, seconds: 3 },
      ],
      plan: { grade: "moody" },
    });
    // This voice is quieter than normal, so the score has to come down further than the usual dip.
    assert.ok(musicCutDb > 1 && musicCutDb <= 12, `cut ${musicCutDb}`);
    const loud = {
      folder,
      film: file("film.mp4"),
      tracks: [{ file: file("music.wav"), role: "music" as const, startSeconds: 0, seconds: 6 }],
    };
    await mixFilm({ ...loud, plan: { grade: "natural", musicDb: -20 } });
    const before = musicCut(
      await ffmpeg(loudnessArgs(file("stem-voice.wav"))),
      await ffmpeg(loudnessArgs(file("stem-music.wav"))),
    );
    assert.equal(before, 0);
    await ffmpeg(["-y", ...tone(300, 6, 0.6), file("a.wav")]);
    await ffmpeg(["-y", ...tone(600, 6, 0.6), file("b.wav")]);
    const same = musicCut(await ffmpeg(loudnessArgs(file("a.wav"))), await ffmpeg(loudnessArgs(file("b.wav"))));
    assert.ok(same > 9 && same <= 12, `cut ${same}`);
    const info = probeMp4(await readFile(final));
    assert.equal(info.width, 720);
    assert.equal(info.hasAudio, true);
    assert.ok(Math.abs(info.durationSeconds! - 6) < 0.2);
    const loudness = readLoudness(await ffmpeg(loudnessArgs(final)))!;
    assert.ok(Math.abs(loudness + 16) < 2, `loudness ${loudness}`);

    const expected = {
      seconds: 6, actualSeconds: info.durationSeconds, portrait: true,
      width: info.width, height: info.height, wantsSound: true, hasSound: true,
    };
    assert.equal(readInspection(await ffmpeg(inspectArgs(final, true)), expected).serious, false);
    await ffmpeg([
      "-y", "-f", "lavfi", "-i", "color=black:s=720x1280:r=24:d=6",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", file("black.mp4"),
    ]);
    const faults = readFilmFaults(await ffmpeg(faultArgs(file("black.mp4"), false)), 8);
    assert.match(faults[0].body, /black for/);
    const broken = readInspection(await ffmpeg(inspectArgs(file("black.mp4"), false)), { ...expected, hasSound: false });
    assert.equal(broken.serious, true);
    assert.match(broken.problems.join(" "), /black picture/);
    assert.match(broken.problems.join(" "), /no sound/);
  });
});

const reviewNote = (patch: Partial<ReviewNote>): ReviewNote => ({
  id: "n", episode_id: "e", export_id: "f", scene_id: "s1", run_id: null, number: 1, author: "you",
  at_seconds: 0, shot_seconds: 0, body: "Fix it", fix: null, target: "shot", topic: null, status: "open", ...patch,
});

test("timecoded notes find their shot and become corrections", () => {
  const shots = placeShots([
    { sceneId: "s1", takeId: "t1", title: "Door", seconds: 10 },
    { sceneId: "s2", takeId: "t2", title: "Kiss", seconds: 15 },
  ]);
  assert.equal(shotAt(shots, 9.9)?.title, "Door");
  assert.equal(shotAt(shots, 10)?.title, "Kiss");
  assert.equal(timecode(83.4), "1:23");
  const times = frameTimes(shots);
  assert.ok(times.every((frame) => frame.at > frame.shot.start && frame.at < frame.shot.start + frame.shot.seconds));
  assert.ok(frameTimes(placeShots(Array.from({ length: 30 }, () => ({ ...shots[0] })))).length <= 40);

  const notes = [
    reviewNote({ number: 1, shot_seconds: 4, body: "Wrong dress" }),
    reviewNote({ number: 2, target: "quieter" }),
    reviewNote({ number: 3, scene_id: null }),
    reviewNote({ number: 4, status: "dismissed" }),
    reviewNote({ number: 5, target: "none" }),
  ];
  const sorted = sortNotes(notes);
  assert.deepEqual([[...sorted.byScene.keys()], sorted.music.length, sorted.unplaced.length], [["s1"], 1, 1]);
  assert.equal(sortNotes(notes, [2]).byScene.size, 0);
  const text = shotCorrection(sorted.byScene.get("s1")!, [reviewNote({ body: "Keep the hat" })]);
  assert.match(text, /second 4: Wrong dress[\s\S]*Keep the hat/);
  assert.equal(nextMusicDb(0, notes.slice(1, 2)), -4);
  assert.equal(nextMusicDb(-8, [reviewNote({ target: "music" })]), 0);
});

test("only the newest version of a scene is used", () => {
  for (const title of ["EP_01: Wine in the Face", "ep 1 - Wine in the Face", "Wine in the Face (v2)", "Wine in the Face - new version"]) {
    assert.equal(sceneKey(title), "wine in the face", title);
  }
  assert.equal(sceneKey("Something New"), "something new");
  assert.equal(sceneKey("EP_01"), "ep 01");
  const scene = (id: string, title: string, day: number) => ({ id, title, created_at: `2026-12-0${day}T00:00:00Z` });
  const take = (scene_id: string, day: number, status = "ready") => ({ scene_id, status, created_at: `2026-12-0${day}T00:00:00Z` });
  const scenes = [scene("old", "Wine", 1), scene("mid", "Door", 1), scene("new", "EP_01: Wine", 2)];
  const used = (takes: ReturnType<typeof take>[]) => currentVersions(scenes, takes).scenes.map((item) => item.id);
  // Worked on last wins, and it keeps the first place in the story.
  assert.deepEqual(used([take("old", 1), take("new", 3)]), ["new", "mid"]);
  assert.deepEqual(used([take("old", 4), take("new", 3)]), ["old", "mid"]);
  assert.deepEqual(used([take("old", 4, "failed"), take("new", 3)]), ["new", "mid"]);
  assert.equal(currentVersions(scenes, [take("new", 3)]).replacedBy.get("old"), "new");
  // Two real scenes with the same name both stay.
  assert.equal(currentVersions([scene("a", "Kitchen", 1), scene("b", "Kitchen", 2)], []).scenes.length, 2);
});

const footage = (patch: Partial<Footage> = {}): Footage => ({
  seconds: 20, fps: 24, cuts: [10], quiet: [], faults: [], lines: [],
  clips: [
    { sceneId: "s1", takeId: "t1", title: "A", start: 0, end: 10 },
    { sceneId: "s2", takeId: "t2", title: "B", start: 10, end: 20 },
  ],
  ...patch,
});
const cutList = (...pieces: Array<[number, number]>) =>
  JSON.stringify({ pieces: pieces.map(([from, to]) => ({ from, to, why: "" })), summary: "Tighter." });
const near = (actual: number[][], wanted: number[][]) => {
  assert.equal(actual.length, wanted.length, JSON.stringify(actual));
  actual.forEach((row, i) => row.forEach((value, j) => assert.ok(Math.abs(value - wanted[i][j]) < 0.06, JSON.stringify(actual))));
};

test("an edit keeps lines whole and never repeats a moment", () => {
  const read = (answer: string, patch: Partial<Footage> = {}) =>
    readEdit(answer, footage(patch)).pieces.map((piece) => [piece.clip, piece.from, piece.to]);
  near(read(cutList([2, 8], [12, 19])), [[0, 2, 8], [1, 12, 19]]);
  // Over the join: one piece per clip, and a sliver of the next clip is dropped.
  near(read(cutList([2, 15])), [[0, 2, 10], [1, 10, 15]]);
  near(read(cutList([1, 10.2], [12, 18])), [[0, 1, 10], [1, 12, 18]]);
  // The same moment twice is used once.
  near(read(cutList([1, 8], [2, 7], [12, 18])), [[0, 1, 8], [1, 12, 18]]);
  // A cut in the middle of a line moves to before or after it.
  const lines = [{ start: 3, end: 6, text: "I know what you did." }];
  near(read(cutList([4, 9], [11, 19]), { lines }), [[0, 2.88, 9], [1, 11, 19]]);
  near(read(cutList([0, 4], [11, 19]), { lines }), [[0, 0, 6.18], [1, 11, 19]]);
  // A real pause inside the line is a safe place to cut.
  near(read(cutList([0, 4.5], [11, 19]), { lines, quiet: [{ start: 4.3, end: 4.9 }] }), [[0, 0, 4.45], [1, 11, 19]]);
  assert.throws(() => read(cutList([0, 3])), /too much/);
  assert.throws(() => read("no"), Error);
});

test("the same clips reuse their edit, and music and notes follow the cut", () => {
  assert.equal(sameTakes(["a", "b"], ["a", "b"]), true);
  assert.equal(sameTakes(["a", "b"], ["a", "c"]), false);
  assert.equal(sameTakes(undefined, []), false);
  const plan = {
    ...planFilmFinish({
      title: "T", logline: null, grade: "natural", music: "", sound: "", places: [],
      clips: [{ title: "A", prompt: "a", seconds: 10 }, { title: "B", prompt: "b", seconds: 10 }],
    }),
    shots: [{ sceneId: "s1", takeId: "t1", title: "A", seconds: 10 }, { sceneId: "s2", takeId: "t2", title: "B", seconds: 10 }],
  };
  const clips = placeClips(plan, [5, 10.1], 20.2);
  assert.deepEqual(clips.map((clip) => [clip.start, clip.end]), [[0, 10.1], [10.1, 20.2]]);
  const pieces = [{ clip: 0, from: 2, to: 5, why: "" }, { clip: 0, from: 7, to: 9, why: "" }, { clip: 1, from: 12.1, to: 18.1, why: "" }];
  const after = planAfterEdit(plan, { pieces }, clips);
  assert.ok(Math.abs(after.cues[0].seconds - 11) < 1e-9);
  const shots = placeShots(after.shots);
  // 3.5 seconds into the film is 7.5 seconds into the first clip, and back.
  assert.equal(clipSecond(shotAt(shots, 3.5)!, 3.5), 7.5);
  assert.equal(findMoment(shots, "s1", 7.5), 3.5);
  assert.equal(findMoment(shots, "s1", 0), 0);
  assert.equal(findMoment(shots, "gone", 1), null);
});

test("a note's own words decide what a redo changes", () => {
  const cases = {
    "lower the music volume across the whole episode": "quieter",
    "The music is too loud here": "quieter",
    "I can't hear the music": "louder",
    "use different music": "music",
    "this scene repeats": "edit",
    "this part is too long": "edit",
    "his shirt should be blue": "shot",
    "She should throw the wine in his face": "shot",
    "he should be wearing the same clothes": "shot",
  };
  for (const [body, target] of Object.entries(cases)) assert.equal(guessTarget(body), target, body);
});

test("the real video editor cuts the best moments together", async () => {
  await withTempFolder(async (folder) => {
    const file = (name: string) => path.join(folder, name);
    // Red, white, blue, each with its own note, so every moment can be recognised.
    await ffmpeg([
      "-y",
      ...["red", "white", "blue"].flatMap((colour) => ["-f", "lavfi", "-i", `color=${colour}:s=720x1280:r=24:d=4`]),
      ...[300, 600, 1200].flatMap((hz) => ["-f", "lavfi", "-i", `sine=f=${hz}:d=4:r=48000`]),
      "-filter_complex", "[0:v][3:a][1:v][4:a][2:v][5:a]concat=n=3:v=1:a=1[v][a]",
      "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", file("film.mp4"),
    ]);
    const found = readFootage(await ffmpeg(footageArgs(file("film.mp4"), true)), 12);
    assert.equal(found.fps, 24);
    near([found.cuts], [[4, 8]]);
    assert.ok(found.faults.some((fault) => fault.kind === "frozen"));
    const times = readStillTimes(await ffmpeg(stillsArgs(file("film.mp4"), frameStep(12), file("still-%03d.jpg"))));
    assert.ok(times.length >= 16 && times[0] === 0 && times.at(-1)! > 11, JSON.stringify(times));

    // Out of order on purpose: blue, red, white.
    const pieces = [{ from: 9, to: 11 }, { from: 1, to: 2.5 }, { from: 5, to: 7.5 }];
    const { file: edited, buffer } = await renderEdit({ folder, film: file("film.mp4"), pieces, fps: 24 });
    const info = probeMp4(buffer);
    assert.deepEqual([info.width, info.height, info.hasAudio], [720, 1280, true]);
    assert.ok(Math.abs(info.durationSeconds! - 6) < 0.1, String(info.durationSeconds));
    const cuts = readFootage(await ffmpeg(footageArgs(edited, true)), 6).cuts;
    near([cuts], [[2, 3.5]]);
    // The sound changes with the picture.
    const pitch = async (at: number) => {
      await ffmpeg(["-y", "-ss", String(at), "-t", "0.2", "-i", edited, "-vn", "-ac", "1", "-ar", "48000", "-f", "s16le", file("raw")]);
      const raw = await readFile(file("raw"));
      let crossings = 0;
      for (let i = 2; i + 1 < raw.length; i += 2) if (raw.readInt16LE(i - 2) < 0 !== raw.readInt16LE(i) < 0) crossings += 1;
      return crossings / 2 / (raw.length / 2 / 48000);
    };
    for (const [at, hz] of [[0.2, 1200], [1.7, 1200], [2.1, 300], [3.2, 300], [3.6, 600], [5.6, 600]]) {
      const heard = await pitch(at);
      assert.ok(Math.abs(heard - hz) < hz * 0.12, `${at}s sounds like ${heard}, not ${hz}`);
    }
  });
});

test("Exec note keeps only what it is sure about", () => {
  const found = readExecNotes(
    `{"notes": [
      {"at": "0:12", "topic": "costume", "problem": "Her dress turns red.", "fix": "Sara wears the white dress.", "sure": true},
      {"at": "0:14", "topic": "story", "problem": "Maybe slow", "fix": "", "sure": false},
      {"at": "0:20", "topic": "edit", "problem": "The same line twice.", "fix": "Keep one.", "redo": "edit", "sure": true},
      {"at": "9:00", "topic": "edit", "problem": "After the end", "fix": "", "sure": true}]}`,
    60,
  );
  assert.deepEqual(found.map((note) => [note.at, note.topic, note.target]), [[12, "costume", "shot"], [20, "edit", "edit"]]);
});

test("the co-pilot can only redo at a price the user has seen", () => {
  assert.equal(priceWasShown("This costs $3.21. Shall I?", "$3.21"), true);
  assert.equal(priceWasShown("This costs $3.215", "$3.21"), false);
  assert.equal(priceWasShown(null, "$3.21"), false);
  assert.equal(priceWasShown("That is 1,120 credits.", "120 credits"), false);
  assert.equal(priceWasShown("That is 120 credits.", "120 credits"), true);
});

test("a redo that fails keeps the old clip", () => {
  const item: RunItem = { sceneId: "s", title: "Door", takeId: "new", retried: true, redoOf: "old" };
  assert.equal(keepOldVersion(item, "Refused."), true);
  assert.equal(item.takeId, "old");
  assert.equal(keepOldVersion(item, "Again"), false);
  assert.match(keptMessage([item])!, /Door: Refused/);
  assert.equal(keepOldVersion({ sceneId: "s", title: "", takeId: null, retried: false }, "x"), false);
});

test("notes become lessons that later episodes follow", () => {
  const lesson = (patch: Partial<Lesson>): Lesson => ({
    id: "a", user_id: "u", series_id: null, area: "shot", rule: "Keep faces lit.", times: 1, active: true, edited: false, ...patch,
  });
  const known = [lesson({}), lesson({ id: "b", series_id: "other", rule: "Only there" }), lesson({ id: "c", active: false })];
  assert.deepEqual(pickLessons(known, "show", ["shot"]).map((item) => item.id), ["a"]);
  assert.deepEqual(
    readLessons(`{"lessons": [
      {"same_as": 1, "area": "shot", "every_show": true, "rule": "Keep every face lit."},
      {"same_as": null, "area": "music", "every_show": false, "rule": "Use krar."},
      {"same_as": null, "area": "nonsense", "rule": "No"}]}`, known).map((item) => [item.id, item.area, item.everyShow]),
    [["a", "shot", true], [null, "music", false]],
  );
  assert.equal(teaches({ author: "exec", status: "open" }), false);
  assert.equal(teaches({ author: "exec", status: "dismissed" }), true);
});

test("episodes are numbered in names and downloads", () => {
  assert.equal(episodeName({ sort_order: 0, title: "The Door" }), "EP_01 - The Door");
  assert.equal(episodeName({ sort_order: 1, title: "EP_02 - The Door" }), "EP_02 - The Door");
  assert.equal(episodeFileName({ sort_order: 9, title: "Who? Me/You" }), "EP_10 - Who MeYou.mp4");
});

test("download all takes the newest finished video of each episode, in order", () => {
  const row = (episode_id: string, asset_id: string | null, status: string, day: number) => ({
    episode_id, asset_id, status, created_at: `2026-12-0${day}T00:00:00Z`,
  });
  const picked = pickFinished(
    [
      { id: "c", sort_order: 1, title: "Same" },
      { id: "a", sort_order: 0, title: "The Door" },
      { id: "b", sort_order: 1, title: "Same" },
      { id: "d", sort_order: 3, title: "Not made" },
    ],
    [
      row("a", "old", "ready", 1),
      row("a", "new", "ready", 2),
      row("a", null, "pending", 3),
      row("b", "b1", "ready", 1),
      row("c", "c1", "ready", 1),
      row("d", null, "failed", 1),
    ],
  );
  assert.deepEqual(picked, [
    { name: "EP_01 - The Door.mp4", assetId: "new" },
    { name: "EP_02 - Same.mp4", assetId: "c1" },
    { name: "EP_02 - Same (2).mp4", assetId: "b1" },
  ]);
  assert.equal(showZipName("Who? Me/You"), "Who MeYou - Episodes.zip");
  assert.equal(showZipName("???"), "Show - Episodes.zip");
});

test("the ZIP opens and keeps every file and name", async () => {
  const names = ["EP_01 - The Door.mp4", "EP_02 - በር.mp4"];
  const bytes = names.map((name) => new TextEncoder().encode(name.repeat(50)));
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  assert.equal(crc32(bytes[0].slice(9), crc32(bytes[0].slice(0, 9))), crc32(bytes[0]));
  const zip = zipBlob(names.map((name, i) => ({ name, data: new Blob([bytes[i]]), crc: crc32(bytes[i]) })));
  const opened = await JSZip.loadAsync(await zip.arrayBuffer(), { checkCRC32: true });
  assert.deepEqual(Object.keys(opened.files), names);
  for (const [i, name] of names.entries()) {
    assert.deepEqual(await opened.file(name)!.async("uint8array"), bytes[i]);
  }
});

test("poster titles always fit, and tiny words are not left alone", () => {
  for (const file of ["anton", "playfair", "cinzel", "montserrat"]) {
    const width = readFont(readFileSync(`assets/fonts/${file}.ttf`));
    const ethiopic = readFont(readFileSync("assets/fonts/ethiopic.ttf"));
    const measure = (text: string) =>
      [...text].reduce((sum, letter) => {
        const wide = width(letter.codePointAt(0)!) ?? ethiopic(letter.codePointAt(0)!);
        assert.ok(wide, `${file} cannot draw ${letter}`);
        return sum + wide;
      }, 0);
    for (const box of Object.values(TITLE_BOX)) {
      for (const title of ["Westlands 2", "It", "Café Señor", "ፍቅር እስከ መቃብር", "Supercalifragilisticexpialidocious", "The Unforgettable Adventures of an Extraordinary Family From Addis"]) {
        const { lines, size } = fitTitle(title, measure, box, 1.1);
        assert.equal(lines.join(" "), title);
        assert.ok(size > 20 && lines.length <= box.lines);
        assert.ok(Math.max(...lines.map(measure)) * size <= box.width + 1 && lines.length * size * 1.1 <= box.height + 1);
      }
      assert.deepEqual(fitTitle("Westlands 2", measure, box, 1.1).lines, ["Westlands 2"]);
    }
  }
});

test("poster and banner share one cast and never ask the AI for words", () => {
  const brief = {
    title: "Secret Title", story: "A ring.", look: "Teal.", ideas: "Rain",
    people: [{ name: "Zuri", description: "28", outfit: "Red gown" }, { name: "Kevin", description: "32", outfit: "" }],
    places: [{ name: "Terrace", description: "Rooftop" }],
  };
  const poster = posterPrompt(brief);
  assert.match(poster, /Picture 2 is Kevin/);
  assert.match(poster, /Picture 3 is the place Terrace/);
  assert.match(bannerPrompt(brief), /picture 2 is Zuri, picture 3 is Kevin/);
  for (const prompt of [poster, bannerPrompt(brief)]) {
    assert.doesNotMatch(prompt, /Secret Title/);
    assert.match(prompt, /no text at all/);
    assert.match(prompt, /Rain/);
  }
  assert.equal(readArtRequest({ step: "everything" }), null);
  assert.deepEqual(readArtRequest({ step: "title", style: "nonsense", title: " Westlands  " }), { step: "title", style: "bold", title: "Westlands" });
  assert.equal(artFileName("Who? Me", "banner", false), "Who Me - Banner (no title).png");
});

test("a poster is charged at its real price", () => {
  const usd = artUsd({ output_tokens: 5500, input_tokens_details: { image_tokens: 5000, text_tokens: 1000 } });
  assert.ok(Math.abs(usd - 0.21) < 1e-9);
  assert.equal(artUsd(undefined), ART_USD);
});

test("customers see credits, admins see dollars, and both approvals hold", () => {
  assert.equal(formatPrice("usd", priceIn("usd", 1.5)), "$1.50");
  assert.equal(formatPrice("credits", priceIn("credits", 1.5)), "24 credits");
  assert.equal(formatPrice("credits", priceIn("credits", 0.01)), "1 credit");
  // Several pieces of work each round up, so the exact charge wins over the converted total.
  assert.equal(priceIn("credits", 1.5, 27), 27);
  assert.equal(priceApproved(27, 27), true);
  assert.equal(priceApproved(28, 27), false);
  assert.equal(priceApproved(1, NaN), false);
  const limits = { perEpisodeUsd: 50, perMonthUsd: 500 };
  const problem = limitProblem({ addUsd: 10, monthUsd: 0, episodeUsd: 45, limits, unit: "credits" })!;
  assert.match(problem, /800 credits limit.*720 credits used, 160 credits more/);
  assert.doesNotMatch(problem, /\$/);
  assert.doesNotMatch(writingPrice(180_000, "credits") + writingPrice(0, "credits"), /\$|cents/);
  const person = { busy: false, main: 1 as const, angles: 5 };
  const pictures = picturesPrice([person, { ...person, busy: true }]);
  assert.ok(pictures.credits >= pictures.usd * 16 && pictures.credits < pictures.usd * 16 + 2);
  // Every pack sells credits for more than the work they buy, after Stripe's 2.9% + $0.30.
  for (const pack of CREDIT_PACKS) assert.ok(pack.cents * 0.971 - 30 > creditsToUsd(pack.credits) * 100, pack.id);
});

test("Stripe messages add credits once and ignore everything that isn't a paid order of ours", async () => {
  const calls: unknown[] = [];
  let known = true;
  const store: PurchaseStore = {
    record: async (input) => (calls.push(input), calls.length === 1),
    settle: async (id, change) => (calls.push([id, change]), known),
    isOurs: async (charge) => charge === "ch_ours",
  };
  const send = (type: string, object: unknown) => handleStripeEvent({ type, data: { object } } as Stripe.Event, "app", store);
  const order = {
    id: "cs_1", payment_status: "paid", payment_intent: "pi_1", client_reference_id: "user", currency: "usd",
    amount_subtotal: 10_000, amount_total: 10_800, livemode: false, metadata: { app: "app", credits: "1000", cents: "10000" },
  };
  assert.equal(await send("checkout.session.completed", { ...order, payment_status: "unpaid" }), "not paid yet");
  assert.equal(await send("checkout.session.completed", { ...order, metadata: {} }), "not ours");
  await assert.rejects(send("checkout.session.completed", { ...order, amount_subtotal: 100 }));
  await assert.rejects(send("checkout.session.completed", { ...order, currency: "jpy" }));
  assert.equal(calls.length, 0);
  assert.equal(await send("checkout.session.completed", order), "credits added");
  assert.deepEqual(calls[0], { userId: "user", sessionId: "cs_1", paymentIntent: "pi_1", credits: 1000, amountCents: 10_800, livemode: false });
  assert.equal(await send("checkout.session.async_payment_succeeded", order), "already added");

  await send("charge.refunded", { id: "ch_ours", payment_intent: "pi_1", amount_refunded: 500 });
  assert.deepEqual(calls.at(-1), ["pi_1", { refundedCents: 500 }]);
  for (const [status, disputed] of [["needs_response", true], ["lost", true], ["won", false], ["warning_needs_response", false]] as const) {
    await send("charge.dispute.closed", { charge: "ch_ours", payment_intent: "pi_1", status });
    assert.deepEqual(calls.at(-1), ["pi_1", { disputed }]);
  }
  known = false;
  assert.equal(await send("charge.refunded", { id: "ch_other", payment_intent: "pi_9", amount_refunded: 5 }), "not ours");
  await assert.rejects(send("charge.refunded", { id: "ch_ours", payment_intent: "pi_9", amount_refunded: 5 }));
  assert.equal(await send("customer.created", {}), "ignored");
});

test("the Stripe address refuses a message without Stripe's signature", async () => {
  process.env.STRIPE_SECRET_KEY = "sk_test_fake";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_fake";
  const { POST } = await import("@/app/api/webhooks/stripe/route");
  const body = JSON.stringify({ id: "evt_1", object: "event", type: "customer.created", data: { object: {} } });
  const post = (signature: string) =>
    POST(new Request("https://studio.test/api/webhooks/stripe", { method: "POST", body, headers: { "stripe-signature": signature } }));
  assert.equal((await post("t=1,v1=bad")).status, 400);
  const good = new Stripe("sk_test_fake").webhooks.generateTestHeaderString({ payload: body, secret: "whsec_fake" });
  assert.equal((await post(good)).status, 200);
  delete process.env.STRIPE_SECRET_KEY;
  assert.equal((await post(good)).status, 503);
});

const adAnswer = () => {
  const shot = (number: number, beat: string, seconds: number, prompt: string) => ({ number, title: `S${number}`, beat, seconds, place: "Kitchen", people: ["Sara"], prompt });
  const version = (title: string) => ({
    title, angle: `${title} idea`, hook: "Steam fills the frame", close: "Sara says order today", look: "Soft window light",
    grade: "warm", music: "Bright guitar", sound: "Quiet kitchen", fixes: [],
    shots: [
      shot(1, "hook", 8, "Sara stares at an empty cup in the Kitchen."),
      shot(2, "turn", 8, "Sara pours Fresh Roast in the Kitchen."),
      shot(3, "cliffhanger", 10, 'Sara says "Order Fresh Roast today."'),
    ],
  });
  return {
    title: "Fresh Roast", line: "Wake up better", contact: "freshroast.example", check: ["Is it roasted daily?"],
    cast: [{ name: "Sara", description: "Woman, 34", wardrobe: "Green linen shirt", voice: "Low, calm" }],
    places: [{ name: "Kitchen", description: "Small bright kitchen" }],
    versions: [version("Slow morning"), version("The race")],
  };
};

test("one brief becomes two ads of exactly the booked length", () => {
  const plan = readAdAnswer(adAnswer(), 30);
  assert.deepEqual(plan.versions.map((v) => v.shots.reduce((sum, item) => sum + item.seconds, 0)), [30, 30]);
  assert.deepEqual(plan.versions.map((v) => v.logline), ["Slow morning idea", "The race idea"]);
  assert.equal(plan.versions[0].adaptation.cliffhanger, "Sara says order today");
  assert.deepEqual(adProblems(plan, "Fresh Roast"), []);
  assert.equal(adProblems(plan, "Gold Tea").length, 2);
  // Shared people and places are paid for once: a person with their angles, and a place.
  const cost = adCost(plan, { videoPerSecond: 0.1, perPicture: 1, perAngle: 0 });
  assert.equal(cost.pictureCount, planCost(plan.versions[0], { people: [], places: [] }, { videoPerSecond: 0.1, perPicture: 1, perAngle: 0 }).pictureCount);
  assert.ok(cost.film >= 6 && Math.abs(cost.total - cost.pictures - cost.film) < 1e-9);
  // The page's copy survives being read again.
  assert.deepEqual(normalizeAdPlan(plan, 30), plan);
  assert.throws(() => readAdAnswer({ ...adAnswer(), versions: [adAnswer().versions[0]] }, 30), /only one version/);
  assert.equal(canFit(1, 30), false);
  assert.throws(() => fitSeconds(plan.versions[0].shots.slice(0, 1), 30));

  const nothing = { title: "", shots: [], fixes: [], hook: "", close: "" };
  const checked = applyAdReview(plan, { versions: [nothing, { ...nothing, hook: "A slammed door", fixes: ["Stronger start"], shots: [{ number: 1, prompt: "Sara slams the door of the Kitchen." }] }] }, 30);
  assert.deepEqual(checked.fixes, ["Version B: Stronger start"]);
  assert.equal(checked.plan.versions[0].adaptation.hook, "Steam fills the frame");
  assert.equal(checked.plan.versions[1].adaptation.hook, "A slammed door");
  assert.equal(checked.plan.versions[1].shots.length, 3);
  assert.match(checked.plan.versions[1].shots[0].prompt, /slams the door/);

  type Node = { type: string; additionalProperties?: boolean; required?: string[]; properties?: Record<string, Node>; items?: Node };
  const walk = (node: Node): void => {
    if (node.type === "object") {
      assert.equal(node.additionalProperties, false);
      assert.deepEqual(node.required, Object.keys(node.properties!));
      Object.values(node.properties!).forEach(walk);
    }
    if (node.type === "array") walk(node.items!);
  };
  walk(AD_SCHEMA as unknown as Node);
});

const adSettings = {
  seconds: 30 as const, product: "Fresh Roast", picked: null,
  card: { brand: "Fresh Roast", line: "Wake up better", contact: "freshroast.example", color: "#7a2e1d", logo: null },
  versions: [{ episodeId: "e1", angle: "a", music: "m", sound: "s", grade: "warm" }],
};

test("an ad stays an ad, and shows stay shows", () => {
  const bible = toBible({ synopsis: "x", ad: adSettings });
  assert.deepEqual(bible.ad, adSettings);
  assert.deepEqual(toBible(bible).ad, adSettings);
  assert.equal(isAd({ bible }), true);
  for (const show of [{ bible: null }, { bible: {} }, { bible: { synopsis: "x" } }]) assert.equal(isAd(show), false);
  assert.equal(adFileName("Fresh/Roast: ቡና", 1), "FreshRoast ቡና - Version B.mp4");
  assert.equal(adWords("Make episode · an episode · Episode ready", true), "Make ad · an ad · Ad ready");
  assert.equal(adWords("Make episode", false), "Make episode");
});

test("the editor, composer and checker know it is a commercial", () => {
  const drama = editSystem();
  const ad = editSystem(adSettings);
  assert.match(drama, /last shot's strongest moment/);
  assert.doesNotMatch(ad, /cliffhanger|strongest moment: a face|award-winning film|seen the show|65 to 95/i);
  for (const part of [/commercials editor/, /between 24 and 27\.5 seconds/, /call to action/, /heard of the product/, /without its end card/]) assert.match(ad, part);
  const exec = systemFor(adSettings);
  for (const part of [/30 second commercial for Fresh Roast/, /never ask for a question or a cliffhanger/, /product's own label/]) assert.match(exec, part);
  assert.doesNotMatch(exec, /drama episode/);
  assert.match(systemFor(undefined), /drama episode/);

  const brief = {
    title: "T", logline: "Coffee", grade: "warm" as const, music: "", sound: "", places: [],
    clips: [{ title: "A", prompt: "x", seconds: 15 }, { title: "B", prompt: "y", seconds: 15 }],
  };
  const music = (plan: { cues: Array<{ role: string; seconds: number; prompt: string }> }) => plan.cues.find((cue) => cue.role === "music")!;
  const plan = planFilmFinish({ ...brief, ad: adSettings });
  assert.match(music(plan).prompt, /This is a commercial/);
  assert.doesNotMatch(music(plan).prompt, /like a great film/);
  assert.match(music(planFilmFinish(brief)).prompt, /like a great film/);
  const shots = [{ title: "A", start: 0, seconds: 15, takeId: "a" }, { title: "B", start: 15, seconds: 15, takeId: "b" }] as unknown as typeof plan.shots;
  const pieces = [{ clip: 0, from: 0, to: 12, why: "" }, { clip: 1, from: 15, to: 29, why: "" }];
  const after = planAfterEdit({ ...plan, shots }, { pieces, card: 4 }, [{ start: 0 }, { start: 15 }]);
  assert.equal(Math.round(music(after).seconds), 30);
});

test("an ad is trimmed to its length without cutting a line", () => {
  const footage = { fps: 24, lines: [{ start: 1, end: 8, text: "a" }, { start: 12, end: 19.5, text: "b" }] };
  const pieces = [{ clip: 0, from: 0, to: 10, why: "" }, { clip: 1, from: 10, to: 20, why: "" }];
  const fitted = fitPieces(pieces, footage, 17.5);
  const total = fitted.reduce((sum, piece) => sum + piece.to - piece.from, 0);
  assert.ok(total <= 17.5 + 1e-6 && total > 17.4, String(total));
  assert.ok(fitted[0].from <= 1 && fitted[0].to >= 8 && fitted[1].from <= 12 && fitted[1].to >= 19.5);
  assert.ok(Math.abs(total + cardSeconds(fitted, 20, 24) - 20) < 0.05);
  // Speech always wins: when nothing can go, the ad runs over a little.
  const talk = fitPieces([{ clip: 0, from: 0, to: 20, why: "" }], { fps: 24, lines: [{ start: 0, end: 20, text: "a" }] }, 17.5);
  assert.equal(talk[0].to, 20);
  assert.equal(cardSeconds(talk, 20, 24), 2.5);
});

test("only real pictures are accepted for the product and logo", () => {
  const url = (type: string, bytes: number[]) => `data:image/${type};base64,${Buffer.from(bytes).toString("base64")}`;
  assert.equal(readPicture(null, "logo"), null);
  assert.equal(readPicture(url("jpeg", [0xff, 0xd8, 0xff, 1]), "logo")!.mediaType, "image/jpeg");
  assert.throws(() => readPicture(url("png", [1, 2, 3]), "logo"), /JPG or PNG/);
  assert.throws(() => readPicture("https://example.com/a.png", "logo"), /JPG or PNG/);
  assert.throws(() => readPicture(`data:image/jpeg;base64,${"/9j/".repeat(420_000)}`, "logo"), /too big/);
});

test("a real ad ends on its end card at exactly the booked length, in the brand's colour", async () => {
  await withTempFolder(async (folder) => {
    const file = (name: string) => path.join(folder, name);
    await ffmpeg(["-y", "-f", "lavfi", "-i", "testsrc=s=720x1280:r=24:d=30", "-f", "lavfi", "-i", "sine=f=440:d=30:r=48000",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", file("film.mp4")]);
    const png = await drawEndCard({ card: adSettings.card, logo: null, width: 720, height: 1280 });
    const pieces = [{ clip: 0, from: 2, to: 14, why: "" }, { clip: 0, from: 15, to: 29, why: "" }];
    const { file: edited, buffer } = await renderEdit({ folder, film: file("film.mp4"), pieces, fps: 24, card: { png, seconds: 4 } });
    const info = probeMp4(buffer);
    assert.deepEqual([info.width, info.height, info.hasAudio], [720, 1280, true]);
    assert.ok(Math.abs(info.durationSeconds! - 30) < 0.1, String(info.durationSeconds));
    await ffmpeg(finalArgs({ film: edited, mix: edited, loudness: -16, grade: "vivid", gradeUntil: 25.99, seconds: 30, output: file("final.mp4") }));
    assert.ok(Math.abs(probeMp4(await readFile(file("final.mp4"))).durationSeconds! - 30) < 0.1);
    const colour = async (name: string, at: number) => {
      await ffmpeg(["-y", "-ss", String(at), "-i", file(name), "-frames:v", "1", "-vf", "crop=40:40:10:10,scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", file("dot")]);
      return [...(await readFile(file("dot")))];
    };
    const wanted = [0x7a, 0x2e, 0x1d];
    const seen = await colour("final.mp4", 28);
    assert.ok(seen.every((value, i) => Math.abs(value - wanted[i]) < 9), String(seen));
  });
});

test("anime is saved on the show, and every other show stays realistic", () => {
  assert.equal(isAnimeShow({ bible: toBible(toBible({ look: "x", anime: true })) }), true);
  for (const bible of [null, {}, { anime: false }, { anime: "true" }, { ad: adSettings }]) assert.equal(isAnimeShow({ bible }), false);
  assert.equal("anime" in toBible({ look: "x" }), false);
});

test("every anime picture asks for a drawing, never a photograph", () => {
  const headshot = buildCharacterHeadshotPrompt("Selam, 27, deep brown skin, tight black curls", { referenceStyle: DEFAULT_REFERENCE_STYLE });
  const first = animePicturePrompt(headshot, { kind: "character", look: "Amber palette", anchor: false });
  assert.ok(first.startsWith(ANIME_PICTURE));
  assert.match(first, /deep brown skin, tight black curls/);
  assert.match(first, /never lightened/);
  assert.ok(first.includes(ANIME_REFERENCE_STYLE));
  assert.doesNotMatch(first, /real photograph|visible pores|Image 1/);
  assert.match(animePicturePrompt(headshot, { kind: "character", look: "", anchor: true }), /Do not copy the face, skin tone/);
  const place = animePicturePrompt("A cafe", { kind: "location", look: "", anchor: true });
  assert.match(place, /Do not copy the place/);
  assert.doesNotMatch(place, /Skin tone/);

  const angle = (options: Parameters<typeof sheetAnglePrompt>[3]) => sheetAnglePrompt("back", "Selam", "Plain shirt.", options);
  for (const referenceStyle of [null, DEFAULT_REFERENCE_STYLE, ANIME_REFERENCE_STYLE]) {
    assert.match(angle({ anime: true, referenceStyle }), /2D anime/);
    assert.doesNotMatch(angle({ anime: true, referenceStyle }), /real photograph|visible pores/i);
  }
  assert.match(angle({ referenceStyle: DEFAULT_REFERENCE_STYLE }), /Real photograph, natural skin texture\./);
});

test("an anime clip names its style first and describes only the people in it", () => {
  const shot = 'Selam in the Cafe says "Stay."';
  const people = [{ name: "Selam", look: `27, deep brown skin. ${"Long braids, ".repeat(80)}` }, { name: "Dawit", look: "35, short beard" }, { name: "Sel", look: "nobody" }];
  const prompt = animeShotPrompt(shot, people);
  assert.match(prompt, /^Premium hand-drawn 2D anime/);
  assert.ok(prompt.includes(shot));
  assert.match(prompt, /Selam: 27, deep brown skin/);
  assert.doesNotMatch(prompt, /Dawit|nobody/);
  assert.ok(prompt.length < 2500, String(prompt.length));
  assert.equal(spokenWords(prompt), spokenWords(shot), "the added rules are never read as dialogue");
  assert.doesNotMatch(animeShotPrompt("An empty street.", people), /Who is in it/);
});

test("the checks accept held drawings in anime and still catch a stuck clip", () => {
  const log = "freeze_start: 2\nfreeze_duration: 3.5\nfreeze_start: 8\nfreeze_duration: 6";
  assert.equal(readFilmFaults(log, 60).length, 2);
  assert.deepEqual(readFilmFaults(log, 60, ANIME_HOLD_SECONDS).map((note) => note.at), [8]);
  const clip = { seconds: 10, actualSeconds: 10, portrait: true, width: 720, height: 1280, wantsSound: false, hasSound: false };
  const held = "freeze_duration: 3.5";
  assert.equal(readInspection(held, clip).problems.length, 1);
  assert.equal(readInspection(held, { ...clip, holdSeconds: ANIME_HOLD_SECONDS }).problems.length, 0);
  assert.equal(readInspection("freeze_duration: 9", { ...clip, holdSeconds: ANIME_HOLD_SECONDS }).serious, true);
  assert.match(systemFor(undefined, true), /2D anime/);
  assert.doesNotMatch(systemFor(undefined), /anime/);
  const art = { title: "T", story: "s", look: "", ideas: "", people: [{ name: "Selam", description: "27", outfit: "" }], places: [] };
  for (const make of [posterPrompt, bannerPrompt]) {
    assert.doesNotMatch(make({ ...art, anime: true }), /Photorealistic/);
    assert.match(make(art), /Photorealistic/);
  }
});

test("blocking is plain text in the shot, and a continuous shot must agree with the one before", () => {
  const known = { people: [], places: [] };
  const shot = (more: object) => ({
    beat: "hook", title: "A", prompt: "Sara sits with Tom in the Kitchen.", seconds: 20, people: ["Sara", "Tom"], place: "Kitchen", ...more,
  });
  const plan = normalizePlan(
    {
      cast: [{ name: "Sara" }, { name: "Tom" }],
      places: [{ name: "Kitchen" }, { name: "Garage" }],
      shots: [
        shot({ blocking: "Sara sits left,\n Tom stands right.", continues: true }),
        shot({ blocking: "Sara sits left, Tom stands right.", continues: true }),
        shot({ prompt: "Sara and Tom in the Kitchen argue." }),
        shot({ prompt: "Sara and Tom in the Garage.", place: "Garage", blocking: "Both stand.", continues: true }),
      ],
    },
    known,
  );
  assert.equal(blockingOf(plan.shots[0].prompt), "Sara sits left, Tom stands right.");
  assert.equal(continuesShot(plan.shots[0].prompt), false, "nothing comes before the first shot");
  assert.equal(continuesShot(plan.shots[1].prompt), true);
  const problems = storyProblems(plan).join("\n");
  assert.match(problems, /Shot 3 does not say where people are/);
  assert.match(problems, /Shot 3 has the same place and people as shot 2/);
  assert.match(problems, /Shot 4 is marked as carrying on from shot 3, but the place changes/);
  assert.doesNotMatch(problems, /Shot 2 (does|has|is marked)/);
  // Saving the page's copy keeps both lines once.
  assert.deepEqual(normalizePlan(plan, known).shots, plan.shots);
  const done = finishPrompt(plan.shots[1], new Map([["Sara", "a red dress"]]), "Warm");
  assert.ok(continuesShot(done) && blockingOf(done));
  // A rewrite that says nothing about positions keeps them. One that does replaces them.
  const kept = applyReview(plan, { shots: [{ number: 2, prompt: "Sara and Tom in the Kitchen whisper.", blocking: "", continues: false }] }, known);
  assert.match(kept.plan.shots[1].prompt, /whisper\.\nBlocking: Sara sits left, Tom stands right\.\nContinues from the shot before\.$/);
  const moved = applyReview(plan, { shots: [{ number: 2, prompt: plan.shots[1].prompt, blocking: "Both stand.", continues: false }] }, known);
  assert.equal(blockingOf(moved.plan.shots[1].prompt), "Both stand.");
  assert.equal(continuesShot(moved.plan.shots[1].prompt), false);
  assert.equal(writeBlocking("A.", "", false), "A.");
  assert.equal(continuesShot('Sara says "the story continues from the last shot".'), false);
});

test("a continuous shot waits for the final version of the one before it", () => {
  const ready = { id: "a", status: "ready", take_number: 1 };
  const none = new Set<string>();
  const item = { sceneId: "s", takeId: "a" };
  assert.deepEqual(linkStep({ ...item, settled: false }, [ready], none), { do: "wait" }, "its check may still remake it");
  assert.deepEqual(linkStep({ ...item, settled: true }, [ready, { ...ready, id: "b", take_number: 2 }], none), { do: "use", takeId: "a" });
  assert.deepEqual(linkStep({ ...item, settled: true }, [{ ...ready, status: "failed" }], none), { do: "stop" });
  assert.deepEqual(linkStep({ ...item, takeId: null, settled: true }, [], none), { do: "stop" });
  // Remaking one shot by hand.
  assert.deepEqual(linkStep(undefined, [ready, { id: "b", status: "pending" }], new Set(["b"])), { do: "wait" });
  assert.deepEqual(linkStep(undefined, [ready, { id: "b", status: "pending" }], none), { do: "use", takeId: "a" });
  assert.deepEqual(
    linkStep(undefined, [{ ...ready, starred: true }, { ...ready, id: "b", take_number: 2 }], none),
    { do: "use", takeId: "a" },
  );
  assert.deepEqual(linkStep(undefined, [], none), { do: "alone" });
  assert.equal(canRetry("The shot before it could not be made, so this one was not filmed. Your credits were returned."), false);
});

test("a waiting shot is never sent early, and is sent once when let go", async () => {
  const t = setup(2);
  t.jobs[1].available_at = HELD_UNTIL;
  await t.engine.run();
  await t.later(60 * MINUTE);
  assert.equal(t.calls.submit, 1);
  assert.equal(t.jobs[1].state, "queued");
  t.jobs[1].available_at = new Date(0).toISOString();
  await t.later(MINUTE);
  await t.later(MINUTE);
  assert.equal(t.calls.submit, 2);
});

test("the last frame goes to HappyWan after the cast and place, with its own instructions", async () => {
  const bodies: Array<ReturnType<typeof buildHappyWanRequest>> = [];
  const provider = createHappyWanProvider({
    env,
    signUrl: async (ref) => `https://files/${ref.storagePath}`,
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return Response.json({ output: { task_id: "t" } });
    },
  });
  const frame = { bucket: "assets", storagePath: "last.jpg" };
  await provider.submit({ id: "1", model: "happywan", params: { ...params, follows: { sceneId: "x", frame } } });
  await provider.submit({ id: "2", model: "happywan", params: { ...params, follows: { sceneId: "x" } } });
  await provider.submit({ id: "3", model: "happywan", params });
  assert.deepEqual(bodies[0].input.media.map((item) => item.url), ["https://files/a.png", "https://files/b.png", "https://files/last.jpg"]);
  assert.ok(bodies[0].input.media.every((item) => item.type === "reference_image"));
  assert.match(bodies[0].input.prompt, /Image 3 is the last frame of the shot just before/);
  assert.deepEqual(bodies[1], bodies[2], "with no frame, the request is what it always was");
});

test("the real video editor saves the very last frame, even when the sound runs longer", async () => {
  await withTempFolder(async (folder) => {
    const clip = path.join(folder, "clip.mp4");
    const last = path.join(folder, "last.jpg");
    // Red for two seconds, then blue for a fifth of a second.
    await ffmpeg([
      "-y", "-f", "lavfi", "-i", "color=red:s=90x160:r=25:d=2", "-f", "lavfi", "-i", "color=blue:s=90x160:r=25:d=0.2",
      "-f", "lavfi", "-i", "sine=d=2.5", "-filter_complex", "[0][1]concat=n=2:v=1[v]", "-map", "[v]", "-map", "2:a", clip,
    ]);
    await ffmpeg(lastFrameArgs(clip, last));
    const raw = path.join(folder, "pixel.rgb");
    await ffmpeg(["-y", "-i", last, "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", raw]);
    const [red, , blue] = await readFile(raw);
    assert.ok(blue > 200 && red < 60, `expected blue, got red ${red}, blue ${blue}`);
  });
});

const seasonStory = {
  question: "Will Hana get her brother back?",
  ending: "She gives up the house to free him.",
  rules: "A debt passes to the oldest child.",
  before: "Their father borrowed money.",
  people: [{ name: "Hana", who: "A nurse", wants: "The letter", needs: "", fears: "", hides: "", believes: "He would do it for me", talks: "Short" }],
  episodes: [
    { title: "The letter", logline: "Hana steals a letter.", because: "", choice: "Hana steals it", turn: "It is for her", leaves: "Who wrote it?" },
    { title: "The price", logline: "Her brother pays.", because: "The theft is seen", choice: "She stays quiet", turn: "He is taken", leaves: "Will she speak?" },
  ],
  payoffs: [{ what: "The blue stamp", planted: 1, paid: 2 }],
  checks: [],
};

test("a season story is cleaned, saved on the show and sets its episode list", () => {
  const story = toStory({ ...seasonStory, extra: "x", people: [...seasonStory.people, { who: "no name" }], checks: ["a", 5] })!;
  assert.equal(story.people.length, 1);
  assert.deepEqual(story.checks, ["a"]);
  assert.equal("extra" in story, false);
  assert.deepEqual(storyOutline(story)[1], { title: "The price", logline: "Her brother pays." });
  // Saved and read again it is the same, so an unchanged story is never written twice.
  assert.deepEqual(toBible(JSON.parse(JSON.stringify({ look: "x", story }))).story, story);
  assert.equal("story" in toBible({ look: "x" }), false);
  for (const bad of [null, "x", {}, { question: "q", episodes: [] }, { ...seasonStory, question: "" }]) assert.equal(toStory(bad), null);
  assert.equal(toReaderNotes([{ reader: "nobody", problem: "p" }, { reader: "actor" }]).length, 1);
});

test("gaps in a season are found before the readers start", () => {
  assert.deepEqual(storyGaps(toStory(seasonStory)!), []);
  const broken = toStory({
    ...seasonStory,
    ending: "",
    people: [{ name: "Kevin" }],
    episodes: seasonStory.episodes.map((episode) => ({ ...episode, because: "", choice: "" })),
    payoffs: [{ what: "A ring", planted: 2, paid: 2 }, { what: "A key", planted: 1, paid: 9 }],
  })!;
  const gaps = storyGaps(broken).join("\n");
  for (const gap of [/no ending/, /Kevin does not want/, /Kevin has no reason/, /causes episode 2/, /choice in episode 1/, /"A ring" pays off/, /"A key" points/]) {
    assert.match(gaps, gap);
  }
  assert.doesNotMatch(gaps, /causes episode 1/);
});

test("the writer reads what was really said in earlier episodes", () => {
  const episodes = [1, 2, 3].map((n) => ({ id: `e${n}`, title: `Title ${n}`, summary: `Summary ${n}.` }));
  const shots = episodes.map(({ id }) => ({
    episode_id: id,
    title: "Kitchen",
    prompt: `Hana folds a shirt. Hana says "You bought the good coffee."\nHana wears a blue coat\nLook: amber light\nBlocking: Hana left.`,
  }));
  const past = pastEpisodes(episodes, shots);
  assert.equal(past.match(/good coffee/g)?.length, 3);
  assert.equal(past.match(/folds a shirt/g)?.length, 2, "only the last two episodes are given in full");
  assert.doesNotMatch(past, /amber light|blue coat|Blocking/);
  assert.ok(past.indexOf("Title 1") < past.indexOf("Title 3"));
  const short = pastEpisodes(episodes, shots, 150);
  assert.match(short, /Episode 1, Title 1\. Summary 1/);
  assert.equal(pastEpisodes([], []), "");
});

test("the writer and the readers share one strict shape", () => {
  const strict = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const item = node as Record<string, unknown>;
    if (item.type === "object") {
      assert.equal(item.additionalProperties, false);
      assert.deepEqual(item.required, Object.keys(item.properties as object));
    }
    Object.values(item).forEach(strict);
  };
  strict(STORY_SCHEMA);
  for (const system of [STORY_SYSTEM, READERS_SYSTEM]) {
    assert.doesNotMatch(system, /undefined|\[object/);
    assert.match(system, /never contradict what is known/);
  }
});

test("an episode is never longer than 90 seconds", () => {
  const shot = (seconds: number, prompt: string) => ({ title: "S", beat: "rising", seconds, people: [], place: "Roof", prompt, blocking: "", continues: false });
  const talk = `Zuri says "${"word ".repeat(40).trim()}"`;
  const long = { shots: [shot(16, talk), shot(18, "Quiet."), shot(14, "Quiet."), shot(19, "Quiet."), shot(20, "Quiet."), shot(16, "Quiet.")] } as unknown as Parameters<typeof fitEpisode>[0];
  const fitted = fitEpisode(long).shots.map((item) => item.seconds);
  assert.equal(fitted.reduce((a, b) => a + b, 0), 90);
  assert.equal(fitted[0], 16);
  assert.deepEqual(fitEpisode({ ...long, shots: long.shots.slice(0, 4) }).shots, long.shots.slice(0, 4));
});

test("lines heard in too many films are caught, and plain ones are left alone", () => {
  assert.deepEqual(
    cheesyLines('Kevin says "You have no idea who you\u2019re dealing with." Zuri says "You bought the good coffee." Kevin says \u201cThis changes everything.\u201d'),
    ["You have no idea who you\u2019re dealing with.", "This changes everything."],
  );
  // Only speech counts, never the description.
  assert.deepEqual(cheesyLines("The light says this changes everything. Hana pays the bill."), []);
  assert.deepEqual(cheesyLines('Hana says "You will pay the driver?" Tom says "It\u2019s over there."'), []);
});

test("nothing in the writer asks for the vertical drama style", () => {
  for (const file of ["lib/episode-plan/write.ts", "lib/writer/prompts.ts", "lib/film/edit-rules.ts", "lib/film/exec-note.ts"]) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /microdrama|on a vertical drama|of a vertical drama|hit vertical/i, file);
  }
  for (const system of [STORY_SYSTEM, READERS_SYSTEM]) assert.match(system, /The standard: a great film/);
});

test("the first-time viewer gets only what is seen and heard", () => {
  const plan = {
    showTitle: "The Secret Heir", title: "The Lie", logline: "Hana hides the truth.",
    adaptation: { hook: "HOOKNOTE", cliffhanger: "ENDNOTE", kept: [], changed: [] },
    cast: [{ name: "Hana", description: "A tall woman of 30.", wardrobe: "", voice: "VOICENOTE" }, { name: "Ann Lee", description: "", wardrobe: "", voice: "" }],
    places: [{ name: "The Roof", description: "A flat roof at night." }],
    shots: [
      { title: "TITLENOTE", beat: "hook", seconds: 10, people: ["Hana"], place: "The Roof", prompt: 'Hana steps onto The Roof. Hana says "Ann Lee, wait."', blocking: "BLOCKNOTE", continues: false },
      { title: "Two", beat: "cliffhanger", seconds: 12, people: ["Ann Lee"], place: "The Roof", prompt: "Ann Lee turns away.", blocking: "", continues: true },
    ],
  } as unknown as Parameters<typeof onScreen>[0];
  const seen = onScreen(plan, { "Ann Lee": "A short woman." });
  assert.doesNotMatch(seen, /NOTE|Secret Heir|The Lie|hides the truth|Hana/);
  assert.match(seen, /Person B: A short woman\./);
  assert.match(seen, /Person A steps onto Place 1\. Person A says "Ann Lee, wait\."/);
  assert.match(seen, /Shot 2, 10 to 22 seconds:\nPerson B turns away\./);
  assert.equal(tableRead(plan), "Shot 1. Hana: Ann Lee, wait.");
  const talk = { ...plan, shots: [{ ...plan.shots[0], prompt: `Hana waits. Mum's phone voice says "Eat." Hana, voice low, says to Ann Lee "Go." Close on Hana's eyes. She looks at Ann Lee and says "Now."` }] };
  assert.equal(tableRead(talk), "Shot 1. Mum: Eat.\nShot 1. Hana: Go.\nShot 1. Hana: Now.");
});

test("a script passes only when a stranger followed it, and a worse rewrite is thrown away", () => {
  const made = (understood: object, serious: number) =>
    toScriptTest({ understood, notes: Array.from({ length: serious }, () => ({ shot: 1, problem: "Lost here.", serious: true })), viewer: {}, lines: [] });
  const all = { wants: true, matters: true, fears: true };
  assert.equal(passes(made(all, 0)), true);
  assert.equal(passes(made(all, 1)), false);
  assert.equal(passes(made({ ...all, matters: false }, 0)), false);
  // An unreadable test never counts as a pass.
  assert.equal(passes(toScriptTest(null)), false);
  assert.equal(isBetter(made({ ...all, matters: false }, 0), made(all, 2), true), false);
  assert.equal(isBetter(made(all, 3), made(all, 2), null), false);
  assert.equal(isBetter(made(all, 1), made(all, 2), null), true);
  // A viewer who saw both unlabelled outranks the number of complaints.
  assert.equal(isBetter(made(all, 1), made(all, 2), false), false);
  assert.equal(isBetter(made(all, 3), made(all, 2), true), true);
  assert.deepEqual(openProblems(made({ ...all, matters: false }, 1)), ["A first-time viewer could not say why it matters.", "Lost here."]);
});

test("the choice between versions is blind, and half-finished versions are dropped", () => {
  const items = [1, 2, 3, 4];
  const mixed = shuffled(items, () => 0);
  assert.deepEqual([...mixed].sort(), items);
  assert.notDeepEqual(mixed, items);
  assert.deepEqual(items, [1, 2, 3, 4]);
  const good = { name: "A", opening: "a", want: "b", loss: "c", secret: "d", turn: "e", ending: "f", why: "g" };
  assert.equal(toApproaches({ approaches: [good, { ...good, ending: "" }, null] }).length, 1);
  assert.deepEqual(toApproaches("no"), []);
});

test("the people who test a script are never asked to fix it", () => {
  assert.match(CRITIC_SYSTEM, /Never suggest a fix/);
  assert.match(LINES_SYSTEM, /Never rewrite a line/);
  for (const system of [COMPARE_SYSTEM, CRITIC_SYSTEM, LINES_SYSTEM, PICK_SYSTEM, VIEWER_SYSTEM, ...Object.values(APPROACHES_SYSTEM)]) {
    assert.doesNotMatch(system, /undefined|\[object/);
  }
});
