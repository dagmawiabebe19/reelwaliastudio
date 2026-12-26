import "server-only";

import { randomUUID } from "node:crypto";
import { getEnv } from "@/lib/ai/shared";
import {
  ART_SIZE,
  ART_USD,
  artFileName,
  artUsd,
  bannerPrompt,
  MAX_CAST,
  MAX_PLACES,
  posterPrompt,
  toStyle,
  type ArtBrief,
  type ArtKind,
  type ArtRequest,
  type TitleStyle,
} from "@/lib/artwork/rules";
import { drawTitle } from "@/lib/artwork/title";
import { withCredits } from "@/lib/credits/meter";
import { usdToCredits } from "@/lib/credits/pricing";
import { createAsset } from "@/lib/db/assets";
import { getDbClient } from "@/lib/db/client";
import { updateSeries } from "@/lib/db/series";
import { toBible } from "@/lib/episode-plan/series";
import { getSignedUrl } from "@/lib/storage/signed-url";
import { createAdminClient } from "@/lib/supabase/admin";

const MODEL = "gpt-image-2.6-sunburst";
const BUCKET = "assets";
/** Under the route's five minutes, so a slow picture ends with a clear message. */
const WAIT_MS = 270_000;

export type ArtState = Record<
  ArtKind,
  { url: string | null; download: string | null; plainDownload: string; title: string | null; style: TitleStyle } | null
> & { bannerIsOld: boolean };

type Saved = { id: string; storage_path: string; prompt: string | null; created_at: string };
type Work = { userId: string; seriesId: string };

const folder = (work: Work) => `${work.userId}/${work.seriesId}/key-art/`;

async function newest(work: Work, name: string): Promise<Saved | null> {
  const db = await getDbClient();
  const { data, error } = await db
    .from("assets")
    .select("id, storage_path, prompt, created_at")
    .eq("owner_id", work.userId)
    .eq("bucket", BUCKET)
    .like("storage_path", `${folder(work)}${name}-%`)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

async function save(work: Work, kind: ArtKind, name: string, picture: Buffer, about: { model: string; prompt: string }) {
  const storagePath = `${folder(work)}${kind}-${name}-${randomUUID()}.png`;
  const upload = () =>
    createAdminClient().storage.from(BUCKET).upload(storagePath, picture, { contentType: "image/png", upsert: true });
  let { error } = await upload();
  // The picture is already paid for, so a hiccup while saving gets one more go.
  if (error) ({ error } = await upload());
  if (error) throw new Error(`The picture was made but could not be saved: ${error.message}`);
  return createAsset({ bucket: BUCKET, storagePath, mediaType: "image", ...ART_SIZE[kind], source: "generated", ...about });
}

async function download(storagePath: string): Promise<Buffer> {
  const { data, error } = await createAdminClient().storage.from(BUCKET).download(storagePath);
  if (error || !data) throw new Error("The saved picture could not be opened.");
  return Buffer.from(await data.arrayBuffer());
}

async function downloadLink(storagePath: string, filename: string): Promise<string> {
  const url = await getSignedUrl(BUCKET, storagePath);
  if (!url) throw new Error("Could not prepare the download.");
  // Added by hand: the storage library encodes the name twice, which garbles Amharic and brackets.
  return `${url}&download=${encodeURIComponent(filename)}`;
}

async function readSeries(seriesId: string) {
  const db = await getDbClient();
  const { data, error } = await db.from("series").select("title, bible, brief_markdown").eq("id", seriesId).single();
  if (error) throw new Error(error.message);
  return data;
}

export async function getArtState(work: Work): Promise<ArtState> {
  const series = await readSeries(work.seriesId);
  const read = async (kind: ArtKind) => {
    const [art, titled] = await Promise.all([newest(work, `${kind}-art`), newest(work, `${kind}-title`)]);
    if (!art) return null;
    // A title drawn before the newest picture belongs to the old picture.
    const current = titled && titled.created_at > art.created_at ? titled : null;
    const [url, titledLink, plainDownload] = await Promise.all([
      getSignedUrl(BUCKET, (current ?? art).storage_path),
      current ? downloadLink(current.storage_path, artFileName(current.prompt || series.title, kind, true)) : null,
      downloadLink(art.storage_path, artFileName(current?.prompt || series.title, kind, false)),
    ]);
    return {
      madeAt: art.created_at,
      picture: {
        url,
        download: titledLink,
        plainDownload,
        title: current?.prompt ?? null,
        style: toStyle(titled?.storage_path.match(/-title-([a-z]+)-/)?.[1]),
      },
    };
  };
  const [poster, banner] = await Promise.all([read("poster"), read("banner")]);
  return {
    poster: poster?.picture ?? null,
    banner: banner?.picture ?? null,
    bannerIsOld: Boolean(poster && banner && poster.madeAt > banner.madeAt),
  };
}

/** Paid, once. It is never tried again by itself. */
async function paint(work: Work, kind: ArtKind, prompt: string, pictures: Buffer[]): Promise<Buffer> {
  const apiKey = getEnv("OPENAI_API_KEY");
  if (!apiKey) throw new Error("Posters need OPENAI_API_KEY.");
  const { width, height } = ART_SIZE[kind];
  const form = new FormData();
  form.append("model", MODEL);
  form.append("prompt", prompt);
  form.append("size", `${width}x${height}`);
  form.append("quality", "max");
  form.append("output_format", "png");
  pictures.forEach((picture, index) => {
    const type = picture[0] === 0xff ? "jpeg" : picture.toString("latin1", 8, 12) === "WEBP" ? "webp" : "png";
    form.append("image[]", new Blob([Uint8Array.from(picture)], { type: `image/${type}` }), `picture-${index + 1}.${type}`);
  });
  return withCredits(
    work.userId,
    usdToCredits(ART_USD),
    `series-art:${work.seriesId}:${randomUUID()}`,
    async () => {
      const response = await fetch("https://api.openai.com/v1/images/edits", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: AbortSignal.timeout(WAIT_MS),
      }).catch((error: unknown) => {
        if (error instanceof Error && error.name === "TimeoutError") {
          throw new Error("The picture took too long, so it was stopped. No credits were used. Try again.");
        }
        throw error;
      });
      const answer = (await response.json().catch(() => ({}))) as {
        data?: Array<{ b64_json?: string }>;
        usage?: Parameters<typeof artUsd>[0];
        error?: { message?: string };
      };
      const picture = answer.data?.[0]?.b64_json;
      if (!response.ok || !picture) {
        throw new Error(`The picture was not made: ${answer.error?.message ?? `error ${response.status}`}`);
      }
      return { result: Buffer.from(picture, "base64"), actualCredits: usdToCredits(artUsd(answer.usage)) };
    },
    { kind: `series-${kind}`, model: MODEL },
  );
}

type Picked = ArtBrief & { files: string[]; ids: string[] };

/** The chosen characters and places, with their pictures in the same order as the prompt lists them. */
async function readBrief(work: Work, chosen: string[], ideas: string): Promise<Picked> {
  const db = await getDbClient();
  const [series, found] = await Promise.all([
    readSeries(work.seriesId),
    db
      .from("ingredients")
      .select("id, kind, name, description, character_id, primary_asset_id")
      .eq("series_id", work.seriesId)
      .in("kind", ["character", "location", "outfit"])
      .order("sort_order"),
  ]);
  if (found.error) throw new Error(found.error.message);
  const rows = found.data ?? [];
  const pick = (kind: string, most: number) => {
    const ready = rows.filter((row) => row.kind === kind && row.primary_asset_id && chosen.includes(row.id));
    return ready.sort((a, b) => chosen.indexOf(a.id) - chosen.indexOf(b.id)).slice(0, most);
  };
  const people = pick("character", MAX_CAST);
  const places = pick("location", MAX_PLACES);
  const picked = [...people, ...places];
  if (!picked.length) throw new Error("Choose at least one character or place that has a picture.");
  const { data: assets, error } = await db
    .from("assets")
    .select("id, bucket, storage_path")
    .in("id", picked.map((row) => row.primary_asset_id!));
  if (error) throw new Error(error.message);
  const files = await Promise.all(
    picked.map(async (row) => {
      const asset = assets?.find((item) => item.id === row.primary_asset_id);
      const url = asset && (await getSignedUrl(asset.bucket, asset.storage_path));
      if (!url) throw new Error(`The picture of ${row.name} could not be opened.`);
      return url;
    }),
  );
  const bible = toBible(series.bible);
  return {
    title: series.title,
    story: bible.outline[0]?.logline || series.brief_markdown || "",
    look: [bible.look, `Colour grade: ${bible.grade}.`].filter(Boolean).join(" "),
    people: people.map((row) => ({
      name: row.name,
      description: row.description ?? "",
      outfit: rows.find((item) => item.kind === "outfit" && item.character_id === row.id)?.description ?? "",
    })),
    places: places.map((row) => ({ name: row.name, description: row.description ?? "" })),
    ideas,
    ...(bible.anime ? { anime: true } : {}),
    files,
    ids: picked.map((row) => row.id),
  };
}

async function open(url: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error("A cast or place picture could not be opened.");
  return Buffer.from(await response.arrayBuffer());
}

/** Free: only the lettering is drawn. */
async function addTitle(work: Work, kind: ArtKind, art: Buffer, title: string, style: TitleStyle) {
  const picture = await drawTitle({ kind, art, title, style });
  const asset = await save(work, kind, `title-${style}`, picture, { model: "title", prompt: title });
  if (kind === "poster") await updateSeries(work.seriesId, { thumbnail_asset_id: asset.id });
}

function savedIds(prompt: string | null): string[] {
  try {
    const ids = (JSON.parse(prompt ?? "") as { pictures?: unknown }).pictures;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export async function makeArt(work: Work, request: ArtRequest): Promise<void> {
  if (request.step === "title") {
    const title = request.title || (await readSeries(work.seriesId)).title;
    const arts = await Promise.all((["poster", "banner"] as const).map(async (kind) => ({ kind, art: await newest(work, `${kind}-art`) })));
    if (!arts.some((item) => item.art)) throw new Error("Make a poster first.");
    for (const { kind, art } of arts) {
      if (art) await addTitle(work, kind, await download(art.storage_path), title, request.style);
    }
    return;
  }

  const kind = request.step;
  let chosen: string[];
  const first: Buffer[] = [];
  if (request.step === "poster") {
    chosen = request.pictures;
  } else {
    const poster = await newest(work, "poster-art");
    if (!poster) throw new Error("Make the poster first, so the banner can match it.");
    chosen = savedIds(poster.prompt);
    first.push(await download(poster.storage_path));
  }
  const brief = await readBrief(work, chosen, request.ideas);
  // The poster already shows the place, so the banner only needs the faces again.
  const files = kind === "poster" ? brief.files : brief.files.slice(0, brief.people.length);
  const prompt = kind === "poster" ? posterPrompt(brief) : bannerPrompt(brief);
  const art = await paint(work, kind, prompt, [...first, ...(await Promise.all(files.map(open)))]);
  await save(work, kind, "art", art, { model: MODEL, prompt: JSON.stringify({ pictures: brief.ids, prompt }) });
  await addTitle(work, kind, art, request.title || brief.title, request.style);
}
