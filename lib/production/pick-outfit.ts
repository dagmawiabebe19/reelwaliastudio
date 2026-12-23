/** Words that say nothing about the clothes. */
const NOISE = /^(sheet|the|and|of|in|a|v\d+|ep\d+|\d+)$/;
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

type OutfitSheet = {
  id: string;
  name: string;
  character_id: string;
  created_at?: string;
  character?: { name: string } | null;
  costume?: { name: string } | null;
};

/**
 * One outfit per person in each shot: the one whose name best fits the shot's words.
 * Sending every outfit a person owns makes the video model mix them.
 */
export function pickOutfits<T extends OutfitSheet>(prompt: string, sheets: T[]): T[] {
  const spoken = new Set(words(prompt));
  const score = (sheet: T) => {
    const person = new Set(words(sheet.character?.name ?? ""));
    const fit = (name: string) => {
      const clothes = words(name).filter((word) => !NOISE.test(word) && !person.has(word));
      return clothes.length ? clothes.filter((word) => spoken.has(word)).length / clothes.length : 0;
    };
    if (prompt.toLowerCase().includes(`@sheet:${sheet.name.toLowerCase()}`)) return 2;
    return Math.max(fit(sheet.name), fit(sheet.costume?.name ?? ""));
  };
  const best = new Map<string, { sheet: T; score: number }>();
  for (const sheet of sheets) {
    const current = best.get(sheet.character_id);
    const mine = score(sheet);
    const newer = (sheet.created_at ?? "") > (current?.sheet.created_at ?? "");
    if (!current || mine > current.score || (mine === current.score && newer)) {
      best.set(sheet.character_id, { sheet, score: mine });
    }
  }
  return sheets.filter((sheet) => best.get(sheet.character_id)?.sheet === sheet);
}
