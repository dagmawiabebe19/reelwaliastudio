/** Integer credit display — no decimals. */
export function formatCredits(amount: number): string {
  return new Intl.NumberFormat("en-US").format(amount);
}

export function formatUsd(amount: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(amount);
}
