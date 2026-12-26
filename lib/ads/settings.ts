/** What makes a production an ad. Saved with its look and music, so no database change is needed. Pure code. */
export const AD_LENGTHS = [30, 60, 90] as const;
export type AdLength = (typeof AD_LENGTHS)[number];
export const VERSION_NAMES = ["A", "B"] as const;

/** The last seconds of an ad: real type and the real logo, so nothing is ever misspelled. */
export type EndCard = {
  brand: string;
  line: string;
  contact: string;
  /** Background, like #1a1a1a. */
  color: string;
  logo: { bucket: string; storagePath: string } | null;
};
export type AdVersion = { episodeId: string; angle: string; music: string; sound: string; grade: string };
export type AdSettings = {
  seconds: AdLength;
  product: string;
  card: EndCard;
  versions: AdVersion[];
  /** The version the user chose. */
  picked: string | null;
};
/** What the edit, the score and Exec note need to know about an ad. */
export type AdFinish = Pick<AdSettings, "seconds" | "product" | "card">;

const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
const record = (value: unknown) => (value && typeof value === "object" ? value : {}) as Record<string, unknown>;

export const toAdLength = (value: unknown): AdLength => AD_LENGTHS.find((length) => length === Number(value)) ?? 30;
export const DEFAULT_COLOR = "#141414";
export const toColor = (value: unknown) =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : DEFAULT_COLOR;

export function toEndCard(raw: unknown): EndCard {
  const input = record(raw);
  const logo = record(input.logo);
  return {
    brand: text(input.brand, 60),
    line: text(input.line, 90),
    contact: text(input.contact, 120),
    color: toColor(input.color),
    logo:
      typeof logo.bucket === "string" && typeof logo.storagePath === "string"
        ? { bucket: logo.bucket, storagePath: logo.storagePath }
        : null,
  };
}

/** Clean what the database holds. Null for a show. */
export function toAd(raw: unknown): AdSettings | null {
  if (!raw || typeof raw !== "object") return null;
  const input = raw as Record<string, unknown>;
  return {
    seconds: toAdLength(input.seconds),
    product: text(input.product, 80),
    card: toEndCard(input.card),
    versions: (Array.isArray(input.versions) ? input.versions : []).slice(0, 2).map((item) => ({
      episodeId: text(item?.episodeId, 40),
      angle: text(item?.angle, 400),
      music: text(item?.music, 400),
      sound: text(item?.sound, 300),
      grade: text(item?.grade, 20),
    })),
    picked: text(input.picked, 40) || null,
  };
}

export const isAd = (show: { bible?: unknown }) => toAd(record(show.bible).ad) !== null;

/** "Fresh Roast - Version A.mp4": safe on every computer. */
export function adFileName(title: string, version: number): string {
  const name = title.replace(/[^\p{L}\p{M}\p{N} _-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 90).trim() || "Ad";
  return `${name} - Version ${VERSION_NAMES[version] ?? version + 1}.mp4`;
}

/** Dark or light letters, whichever reads better on this background. */
export function inkFor(color: string): "#ffffff" | "#111111" {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(color.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.2 ? "#111111" : "#ffffff";
}
