import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { ICON_SM, ICON_STROKE } from "@/components/ui/icon";

/** A section that stays closed until it is needed. */
export function Fold({
  title,
  count,
  defaultOpen = false,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details open={defaultOpen} className="rounded-lg border border-border bg-surface">
      <summary className="focus-ring flex cursor-pointer list-none items-center justify-between rounded-lg px-4 py-3 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
        <span>
          {title}
          {count === undefined ? null : <span className="font-normal text-muted"> ({count})</span>}
        </span>
        <ChevronDown
          className={`${ICON_SM} text-muted transition-transform [details[open]>summary>&]:rotate-180`}
          strokeWidth={ICON_STROKE}
          aria-hidden
        />
      </summary>
      <div className="border-t border-border p-4">{children}</div>
    </details>
  );
}
