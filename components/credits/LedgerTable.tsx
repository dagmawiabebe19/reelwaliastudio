import { formatCredits } from "@/lib/credits/format";
import { categorizeSpendReference, type SpendCategory } from "@/lib/admin/spend-category";
import type { CreditLedgerEntry } from "@/lib/credits/types";

const LABELS: Record<string, string> = {
  reservation: "Set aside",
  commit: "Charged",
  refund: "Returned",
  purchase: "Bought",
  adjustment: "Correction",
};

const WORK: Record<SpendCategory, string> = {
  video: "Video clip",
  image: "Picture",
  sheet: "Cast pictures",
  copilot: "Co-pilot",
  other: "Writing, editing or sound",
};

/** Customers see what the credits were for. Admins see the exact reference. */
function describe(entry: CreditLedgerEntry, admin: boolean): string | null {
  if (admin) return entry.reference;
  return ["reservation", "commit", "refund"].includes(entry.type)
    ? WORK[categorizeSpendReference(entry.reference)]
    : null;
}

export function LedgerTable({ entries, admin }: { entries: CreditLedgerEntry[]; admin: boolean }) {
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
      {entries.map((entry) => (
        <li key={entry.id} className="flex items-center justify-between gap-4 px-4 py-2.5 text-sm">
          <span className="min-w-0">
            <span className="block text-foreground first-letter:uppercase">
              {LABELS[entry.type] ?? entry.type.replace(/_/g, " ")}
            </span>
            <span className="block truncate text-xs text-muted" title={describe(entry, admin) ?? undefined}>
              {new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(
                new Date(entry.created_at),
              )}
              {describe(entry, admin) ? ` · ${describe(entry, admin)}` : ""}
            </span>
          </span>
          <span className="shrink-0 font-medium tabular-nums text-foreground">
            {entry.amount >= 0 ? "+" : ""}
            {formatCredits(entry.amount)}
          </span>
        </li>
      ))}
    </ul>
  );
}
