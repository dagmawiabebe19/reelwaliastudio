/** What customers can buy. One-time payments; credits never expire. */
export const CREDIT_PACKS = [
  { id: "starter", cents: 2_500, credits: 250 },
  { id: "episode", cents: 10_000, credits: 1_000 },
  { id: "series", cents: 25_000, credits: 2_600 },
  { id: "studio", cents: 50_000, credits: 5_500 },
] as const;

export type CreditPack = (typeof CREDIT_PACKS)[number];

export function findPack(id: unknown): CreditPack | null {
  return CREDIT_PACKS.find((pack) => pack.id === id) ?? null;
}
