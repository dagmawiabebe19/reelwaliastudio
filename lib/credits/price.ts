import { formatCredits, formatUsd } from "@/lib/credits/format";
import { usdToCredits } from "@/lib/credits/pricing";

/** Admins see what the work costs us. Customers see the credits they pay. */
export type PriceUnit = "usd" | "credits";

/** `credits` is the exact charge when it is more than one piece of work, because each piece rounds up. */
export function priceIn(unit: PriceUnit, usd: number, credits = usdToCredits(usd)): number {
  return unit === "usd" ? usd : credits;
}

export function formatPrice(unit: PriceUnit, amount: number): string {
  if (unit === "usd") return formatUsd(amount);
  const credits = Math.ceil(amount);
  return `${formatCredits(credits)} credit${credits === 1 ? "" : "s"}`;
}

/** True when the price is no more than the one the user approved, in the same unit. */
export function priceApproved(price: number, approved: number): boolean {
  return price <= approved + 0.005;
}
