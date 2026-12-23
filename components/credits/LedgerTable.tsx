import { formatCredits } from "@/lib/credits/format";
import type { CreditLedgerEntry } from "@/lib/credits/types";

const LABELS: Record<string, string> = {
  reservation: "Set aside",
  commit: "Charged",
  refund: "Returned",
};

export function LedgerTable({ entries }: { entries: CreditLedgerEntry[] }) {
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
      {entries.map((entry) => (
        <li key={entry.id} className="flex items-center justify-between gap-4 px-4 py-2.5 text-sm">
          <span className="min-w-0">
            <span className="block text-foreground first-letter:uppercase">
              {LABELS[entry.type] ?? entry.type.replace(/_/g, " ")}
            </span>
            <span className="block truncate text-xs text-muted" title={entry.reference ?? undefined}>
              {new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(
                new Date(entry.created_at),
              )}
              {entry.reference ? ` · ${entry.reference}` : ""}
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
