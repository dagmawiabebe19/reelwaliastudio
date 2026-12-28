import { usdToCredits } from "@/lib/credits/pricing";
import type { PriceUnit } from "@/lib/credits/price";

/** An uploaded screenplay and its limits. Pure code: used by the server, the page and tests. */
export type Script = { name: string; pages: number; text: string };

/** What someone types or pastes. */
export const MAX_SOURCE_CHARS = 30_000;
/** A screenplay PDF: about 170 full pages. */
export const MAX_SCREENPLAY_CHARS = 300_000;
export const MAX_PDF_BYTES = 50 * 1024 * 1024;

/** Turn the text of each PDF page into one clean script, or say plainly why it can't be used. */
export function joinPages(name: string, pages: string[]): Script {
  const text = pages
    .map((page) => page.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").replace(/^\s*\d+\.?\s*$/gm, ""))
    .join("\n")
    // Characters the database refuses.
    .replace(/\u0000/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  // A scan has pictures of words, so almost no text comes out.
  if (text.replace(/\s/g, "").length < Math.max(80, pages.length * 40)) {
    throw new Error(
      "This PDF is a scan, so its words can't be read. Export the script as a PDF from your writing app, or paste the text.",
    );
  }
  if (text.length > MAX_SCREENPLAY_CHARS) {
    throw new Error("This script is too long. Split it into parts of about 150 pages.");
  }
  return { name: name.slice(0, 120), pages: pages.length, text };
}

/**
 * Shown wherever the paid writing starts. These are estimates: the writer is charged for what it uses.
 * The story is written and checked, then the script is written and checked, so a screenplay is read four times.
 */
export function writingPrice(scriptChars: number, unit: PriceUnit = "usd", job: "all" | "story" | "check" | "script" | "test" = "all"): string {
  // Opus input is $4 per million tokens, estimated at $5 because its token counts run higher. Each pair of reads costs 1.25 + 0.1 of that, as the second comes from the cache.
  const pairs = job === "all" ? 2 : 1;
  const reading = (scriptChars / 3 / 1_000_000) * 5 * 1.35 * pairs;
  const [low, high] = { all: [1.2, 3.2], story: [0.6, 1.5], check: [0.12, 0.4], script: [0.6, 1.8], test: [0.1, 0.9] }[job].map((usd) => usd + reading);
  const cost =
    unit === "credits"
      ? `about ${usdToCredits(low)} to ${usdToCredits(high)} credits`
      : `about $${low.toFixed(2)} to $${high.toFixed(2)}${scriptChars > 0 ? " with this script" : ""}`;
  return `Writing usually costs ${cost}. You approve the script before anything else is made.`;
}
