import { CREDITS_PER_DOLLAR, MARKUP } from "@/lib/credits/pricing";

export type SpendLimits = { perEpisodeUsd: number; perMonthUsd: number };
export const DEFAULT_LIMITS: SpendLimits = { perEpisodeUsd: 12, perMonthUsd: 100 };

export type SpendRow = {
  type: string;
  amount: number;
  reservation_id: string | null;
};

/** Provider dollars behind the ledger: charged work plus work still being held. */
export function ledgerSpendUsd(rows: SpendRow[]): number {
  const byReservation = new Map<string, { held: number; charged: number | null; refunded: boolean }>();
  for (const row of rows) {
    if (!row.reservation_id) continue;
    const entry = byReservation.get(row.reservation_id) ?? { held: 0, charged: null, refunded: false };
    if (row.type === "reservation") entry.held = Math.abs(row.amount);
    if (row.type === "commit") entry.charged = Math.abs(row.amount);
    if (row.type === "refund") entry.refunded = true;
    byReservation.set(row.reservation_id, entry);
  }
  let credits = 0;
  for (const entry of byReservation.values()) {
    credits += entry.charged ?? (entry.refunded ? 0 : entry.held);
  }
  return creditsToUsd(credits);
}

/** What a number of credits costs you at the provider. */
export function creditsToUsd(credits: number): number {
  return credits / (CREDITS_PER_DOLLAR * MARKUP);
}

const usd = (value: number) => `$${value.toFixed(2)}`;

/** Null when the work fits. A half-cent of slack avoids refusing on rounding. */
export function limitProblem(input: {
  addUsd: number;
  monthUsd: number;
  /** Omit for work that belongs to the show, such as cast pictures. */
  episodeUsd?: number;
  limits: SpendLimits;
}): string | null {
  const { addUsd, limits } = input;
  if (input.episodeUsd !== undefined && input.episodeUsd + addUsd > limits.perEpisodeUsd + 0.005) {
    return `This would go over your ${usd(limits.perEpisodeUsd)} limit for one episode: ${usd(input.episodeUsd)} used, ${usd(addUsd)} more needed. You can change the limit on the Credits page.`;
  }
  if (input.monthUsd + addUsd > limits.perMonthUsd + 0.005) {
    return `This would go over your ${usd(limits.perMonthUsd)} limit for the month: ${usd(input.monthUsd)} used, ${usd(addUsd)} more needed. You can change the limit on the Credits page.`;
  }
  return null;
}
