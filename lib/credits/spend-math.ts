import { CREDITS_PER_DOLLAR, MARKUP } from "@/lib/credits/pricing";
import { formatPrice, type PriceUnit } from "@/lib/credits/price";

export type SpendLimits = { perEpisodeUsd: number; perMonthUsd: number };
export const DEFAULT_LIMITS: SpendLimits = { perEpisodeUsd: 12, perMonthUsd: 100 };
/** Customers pay first, so their balance is the real limit. These only stop a runaway: 800 and 8,000 credits. */
export const CUSTOMER_LIMITS: SpendLimits = { perEpisodeUsd: 50, perMonthUsd: 500 };

/** Holds made before the markup was saved with each one. */
const FIRST_MARKUP = 2;

export type SpendRow = {
  type: string;
  amount: number;
  reservation_id: string | null;
  metadata?: Record<string, unknown> | null;
};

/** The markup behind each hold. A charge whose hold isn't in the list counts at today's markup. */
function markups(rows: SpendRow[]): Map<string, number> {
  const found = new Map<string, number>();
  for (const row of rows) {
    if (row.type !== "reservation" || !row.reservation_id) continue;
    const saved = Number(row.metadata?.markup);
    found.set(row.reservation_id, saved > 0 ? saved : FIRST_MARKUP);
  }
  return found;
}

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
  const markup = markups(rows);
  let usd = 0;
  for (const [id, entry] of byReservation) {
    usd += creditsToUsd(entry.charged ?? (entry.refunded ? 0 : entry.held), markup.get(id));
  }
  return usd;
}

/** Provider dollars for charged work only, from the whole ledger. `from` counts charges since then. */
export function chargedUsd(rows: Array<SpendRow & { created_at: string }>, from = 0): number {
  const markup = markups(rows);
  return rows
    .filter((row) => row.type === "commit" && Date.parse(row.created_at) >= from)
    .reduce((sum, row) => sum + creditsToUsd(Math.abs(row.amount), markup.get(row.reservation_id ?? "")), 0);
}

/** What a number of credits costs you at the provider. */
export function creditsToUsd(credits: number, markup = MARKUP): number {
  return credits / (CREDITS_PER_DOLLAR * markup);
}

/** For totals and limits. Prices use usdToCredits, which rounds up. */
export function usdAsCredits(usd: number): number {
  return Math.round(usd * CREDITS_PER_DOLLAR * MARKUP);
}

/** Null when the work fits. A half-cent of slack avoids refusing on rounding. */
export function limitProblem(input: {
  addUsd: number;
  monthUsd: number;
  /** Omit for work that belongs to the show, such as cast pictures. */
  episodeUsd?: number;
  limits: SpendLimits;
  unit?: PriceUnit;
}): string | null {
  const { addUsd, limits, unit = "usd" } = input;
  const show = (usd: number) => formatPrice(unit, unit === "usd" ? usd : usdAsCredits(usd));
  if (input.episodeUsd !== undefined && input.episodeUsd + addUsd > limits.perEpisodeUsd + 0.005) {
    return `This would go over your ${show(limits.perEpisodeUsd)} limit for one episode: ${show(input.episodeUsd)} used, ${show(addUsd)} more needed. You can change the limit on the Credits page.`;
  }
  if (input.monthUsd + addUsd > limits.perMonthUsd + 0.005) {
    return `This would go over your ${show(limits.perMonthUsd)} limit for the month: ${show(input.monthUsd)} used, ${show(addUsd)} more needed. You can change the limit on the Credits page.`;
  }
  return null;
}
