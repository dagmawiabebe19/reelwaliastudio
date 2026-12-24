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

/** Shown wherever the paid writing starts. A script is read twice: by the writer and the story editor. */
export function writingPrice(scriptChars: number, unit: PriceUnit = "usd"): string {
  // Opus input is $4 per million tokens, estimated at $5 because its token counts run higher; the second read comes from the cache at a tenth of that.
  const reading = (scriptChars / 3 / 1_000_000) * 5 * 1.35;
  const extra = scriptChars > 0 ? reading + 0.05 : 0;
  const cost =
    unit === "credits"
      ? `about ${usdToCredits(0.2 + extra)} to ${usdToCredits((scriptChars > 0 ? 0.6 : 0.5) + extra)} credits`
      : scriptChars > 0
      ? `about $${(0.25 + reading).toFixed(2)} to $${(0.65 + reading).toFixed(2)} with this script`
      : "20 to 50 cents";
  return `Writing usually costs ${cost}. You approve the script before anything else is made.`;
}
