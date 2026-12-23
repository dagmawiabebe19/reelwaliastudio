import { splitVoice } from "@/lib/episode-plan/plan";
import { CHARACTER_HEADSHOT_PREFIX } from "@/lib/production/prompts";
import { appendReferenceStyle } from "@/lib/production/reference-style";

/**
 * Deterministic sanitization for character headshot prompts.
 * Keeps the full look and strips
 * story-context wardrobe / situation details that trip image safety filters.
 * Does not mutate the stored ingredient description — only the generation prompt.
 */

const STORY_CONTEXT_PATTERNS: RegExp[] = [
  /\b(strip(?:per|ping)?|dancer|dancewear|stage makeup|pole|club|brothel|escort)\b/gi,
  /\b(cash|money|bills?)\s+(tucked|stuffed|hidden)\s+(in|into|under)\s+(her|his|their)\s+\w+/gi,
  /\b(tucked|stuffed)\s+in\s+(her|his|their)\s+(bra|underwear|panties|cleavage)\b/gi,
  /\b(lingerie|bra|panties|thong|g-string|bikini|revealing|skimpy|sexy|seductive|provocative)\b/gi,
  /\b(nude|naked|topless|bottomless|undressed|disheveled after)\b/gi,
  /\b(first successful night|after (?:her|his|their) (?:first )?night)\b/gi,
  /\b(elaborate dancewear|polished stage makeup)\b/gi,
  /\b(handles? a makeup brush[^.!]*)/gi,
  /\b(with cash[^.!]*)/gi,
  /\b(nervous body language after[^.!]*)/gi,
];

const OCCUPATION_SITUATION_PATTERNS: RegExp[] = [
  /\b(mentor figure in the strip club|newcomer dancer|performance|on stage|backstage)\b/gi,
  /\b(in the (?:strip )?club|at the club|on the dance floor)\b/gi,
];

function stripStoryContext(description: string): string {
  let cleaned = description;
  for (const pattern of [...STORY_CONTEXT_PATTERNS, ...OCCUPATION_SITUATION_PATTERNS]) {
    cleaned = cleaned.replace(pattern, " ");
  }
  return cleaned
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .replace(/^[.,;:\s]+|[.,;:\s]+$/g, "")
    .trim();
}

/** Sends the whole look. Anything left out, like skin tone or a beard, is invented by the picture model. */
export function sanitizeCharacterHeadshotDescription(description: string): string {
  const look = stripStoryContext(splitVoice(description).look).slice(0, 1200);
  if (!look) return "Adult person, neutral expression, plain casual clothing.";
  return (
    `${look.replace(/\.+$/, "")}. ` +
    "Show exactly this skin tone, face, hair, facial hair, age and build. " +
    "Neutral everyday clothing (plain crew-neck shirt), no costumes, no props."
  );
}

export function buildCharacterHeadshotPrompt(
  description: string,
  options?: { referenceStyle?: string | null },
): string {
  const base = `${CHARACTER_HEADSHOT_PREFIX}${sanitizeCharacterHeadshotDescription(description)}`;
  return appendReferenceStyle(base, options?.referenceStyle);
}
