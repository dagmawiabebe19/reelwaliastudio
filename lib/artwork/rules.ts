/** Pure rules for a series' poster and banner. No network, no database. */

export type ArtKind = "poster" | "banner";
export type TitleStyle = "bold" | "elegant" | "epic" | "modern";

export const TITLE_STYLES: Array<{ value: TitleStyle; label: string }> = [
  { value: "bold", label: "Bold" },
  { value: "elegant", label: "Elegant" },
  { value: "epic", label: "Epic" },
  { value: "modern", label: "Modern" },
];

export const ART_SIZE = {
  poster: { width: 1024, height: 1536 },
  banner: { width: 2048, height: 1152 },
} as const;

export const MAX_CAST = 4;
export const MAX_PLACES = 2;
/** The most one picture should cost, with its reference pictures. The real cost is read from the answer. */
export const ART_USD = 0.4;

type Usage = { output_tokens?: number; input_tokens_details?: { image_tokens?: number; text_tokens?: number } };

/** https://developers.openai.com/api/docs/pricing, December 2026: per million, $30 out, $8 pictures in, $5 text in. */
export function artUsd(usage: Usage | undefined): number {
  if (!usage?.output_tokens) return ART_USD;
  const input = usage.input_tokens_details ?? {};
  return (usage.output_tokens * 30 + (input.image_tokens ?? 0) * 8 + (input.text_tokens ?? 0) * 5) / 1_000_000;
}

export type ArtRequest =
  | { step: "poster"; style: TitleStyle; title: string; ideas: string; pictures: string[] }
  | { step: "banner"; style: TitleStyle; title: string; ideas: string }
  | { step: "title"; style: TitleStyle; title: string };

export function toStyle(value: unknown): TitleStyle {
  return TITLE_STYLES.find((item) => item.value === value)?.value ?? "bold";
}

export function readArtRequest(raw: unknown): ArtRequest | null {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const style = toStyle(input.style);
  const ideas = typeof input.ideas === "string" ? input.ideas.trim().slice(0, 600) : "";
  // Empty means the series title.
  const title = typeof input.title === "string" ? input.title.replace(/\s+/g, " ").trim().slice(0, 120) : "";
  if (input.step === "title") return { step: "title", style, title };
  if (input.step === "banner") return { step: "banner", style, title, ideas };
  if (input.step !== "poster") return null;
  const pictures = Array.isArray(input.pictures) ? input.pictures.filter((id): id is string => typeof id === "string") : [];
  return { step: "poster", style, title, ideas, pictures };
}

export type ArtPerson = { name: string; description: string; outfit: string };
export type ArtBrief = {
  title: string;
  story: string;
  look: string;
  people: ArtPerson[];
  places: Array<{ name: string; description: string }>;
  ideas: string;
  anime?: boolean;
};

const short = (value: string, max: number) => value.replace(/\s+/g, " ").trim().slice(0, max);
const NO_TEXT =
  "The picture has no text at all: no title, letters, numbers, signs, logos, credits, watermark or border. The title is added later.";

/** Reference pictures are sent in the same order as this list: people first, then places. */
export function posterPrompt(brief: ArtBrief): string {
  const people = brief.people.map(
    (person, index) =>
      `- Picture ${index + 1} is ${person.name}: ${short(person.description, 350)}${person.outfit ? ` Wears: ${short(person.outfit, 220)}` : ""}`,
  );
  const places = brief.places.map(
    (place, index) => `- Picture ${brief.people.length + index + 1} is the place ${place.name}: ${short(place.description, 250)}`,
  );
  return [
    "Create the key art for a premium TV drama: one finished vertical theatrical poster image that makes someone stop scrolling and press play.",
    brief.story ? `The story: ${short(brief.story, 500)}` : "",
    brief.look ? `The show's look: ${short(brief.look, 500)}` : "",
    `The reference pictures:\n${[...people, ...places].join("\n")}`,
    people.length
      ? "Everyone listed is in the poster exactly once and nobody else has a visible face. Match each face, age, skin tone, hair and build to that person's picture so they are recognisable as the same person. A reference picture may show several views of one person."
      : "No people. The place itself carries the mood.",
    people.length > 1
      ? "Compose it like a studio one-sheet: the first person is the lead and the largest, the others are arranged around them by size and depth so the relationships and conflict read at a glance. Vary who looks at camera and who looks at whom. No line-up, no grid, no copies of the reference poses."
      : "Compose it like a studio one-sheet, with one strong silhouette and one clear emotion. Do not copy the reference pose.",
    places.length ? "Build the world behind them from the place pictures, with real depth." : "",
    brief.anime
      ? "Hand-drawn 2D anime key visual in exactly the drawing style of the pictures: clean ink lines, cel shading, painted background, dramatic light, controlled colour palette. Skin tones and hair stay exactly as in the pictures. Never photoreal, never 3D. It must still read at thumbnail size."
      : "Photorealistic, one coherent light source, motivated rim light, rich natural skin texture, controlled colour palette, fine detail in hands and fabric. It must still read at thumbnail size.",
    "Layout: keep every face in the upper two thirds and inside the middle 80 percent of the width. The bottom quarter is calm and darker, with clothing, shadow or ground only, because the title goes there. Fill the frame to every edge.",
    NO_TEXT,
    brief.ideas ? `The director also asks: ${short(brief.ideas, 600)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The first reference picture is the finished poster art. The people follow, to keep their faces right. */
export function bannerPrompt(brief: ArtBrief): string {
  return [
    "Picture 1 is the finished vertical poster art of a TV drama. Create the matching wide banner for the same campaign.",
    "Keep the same people, faces, clothes, jewellery, place, light, colours and mood as picture 1, so the two are clearly a pair. Recompose it for the wide frame instead of stretching or simply cropping it, and extend the place to the sides.",
    brief.people.length
      ? `The pictures after it show the cast, for their faces only: ${brief.people.map((person, index) => `picture ${index + 2} is ${person.name}`).join(", ")}. Everyone in picture 1 appears exactly once, and nobody is added.`
      : "",
    "Layout: the people are grouped in the right 55 percent of the frame, with faces between 12 and 70 percent of the height. The left 42 percent is calm, darker background without people or bright detail, because the title goes there. Nothing important touches the top or bottom edge.",
    brief.anime
      ? "Hand-drawn 2D anime, same drawing style and finish as picture 1. Fill the frame to every edge."
      : "Photorealistic, same finish as picture 1. Fill the frame to every edge.",
    NO_TEXT,
    brief.ideas ? `The director also asks: ${short(brief.ideas, 600)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Where the title sits. It stays visible when ReelWalia crops a poster to 9:16 or a banner to 21:9. */
export const TITLE_BOX = {
  poster: { left: 122, top: 1100, width: 780, height: 330, maxSize: 210, lines: 3 },
  banner: { left: 120, top: 230, width: 590, height: 560, maxSize: 210, lines: 4 },
} as const;

/** The largest title that fits: every way to break the lines is compared. `measure` gives a width in ems. */
export function fitTitle(
  title: string,
  measure: (text: string) => number,
  box: { width: number; height: number; maxSize: number; lines: number },
  lineHeight: number,
): { lines: string[]; size: number } {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return { lines: [], size: 0 };
  let best = { lines: [words.join(" ")], size: 0 };
  let bestScore = 0;
  for (let from = 0; from < words.length; from += 1) {
    for (let to = from + 1; to <= words.length; to += 1) {
      const target = measure(words.slice(from, to).join(" ")) + 1e-6;
      const lines: string[] = [];
      for (const word of words) {
        const joined = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
        if (lines.length && measure(joined) <= target) lines[lines.length - 1] = joined;
        else lines.push(word);
      }
      if (lines.length > box.lines) continue;
      const widest = Math.max(...lines.map(measure));
      const size = Math.min(box.maxSize, box.width / widest, box.height / (lines.length * lineHeight));
      // One tiny word alone on a line looks like a mistake, and fewer lines are cleaner.
      const lonely = lines.length > 1 && Math.min(...lines.map(measure)) < widest * 0.4;
      const score = size * (lonely ? 0.6 : 1) * (1 - lines.length * 0.03);
      if (score > bestScore) {
        best = { lines, size };
        bestScore = score;
      }
    }
  }
  if (!best.size) best.size = Math.min(box.maxSize, box.width / measure(best.lines[0]), box.height / lineHeight);
  return { lines: best.lines, size: Math.floor(best.size) };
}

/** "Westlands 2 - Poster.png": safe on every computer. */
export function artFileName(title: string, kind: ArtKind, withTitle: boolean): string {
  const name = title.replace(/[^\p{L}\p{M}\p{N} _-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 100).trim() || "Series";
  return `${name} - ${kind === "poster" ? "Poster" : "Banner"}${withTitle ? "" : " (no title)"}.png`;
}
