"use client";

import { useActionState } from "react";
import { saveLimitsAction } from "@/app/(app)/credits/limits-action";
import { Button } from "@/components/ui/Button";
import type { PriceUnit } from "@/lib/credits/price";
import { usdAsCredits, type SpendLimits } from "@/lib/credits/spend-math";

export function LimitsForm({ limits, unit }: { limits: SpendLimits; unit: PriceUnit }) {
  const name = unit === "usd" ? "$" : "credits";
  const amount = (usd: number) => (unit === "usd" ? usd : usdAsCredits(usd));
  const [result, save, pending] = useActionState(saveLimitsAction, null);
  return (
    <form action={save} className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
        {(
          [
            ["episode", `Per episode, clips only (${name})`, amount(limits.perEpisodeUsd)],
            ["month", `Per month, everything (${name})`, amount(limits.perMonthUsd)],
          ] as const
        ).map(([field, label, value]) => (
          <label key={field} className="flex flex-col justify-end text-sm text-muted">
            {label}
            <input
              key={value}
              className="studio-input mt-1"
              name={field}
              type="number"
              min="1"
              step={unit === "usd" ? "0.01" : "1"}
              required
              defaultValue={value}
            />
          </label>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? "Saving…" : "Save limits"}
        </Button>
        {result ? (
          <p role="status" className={`text-sm ${result.ok ? "text-muted" : "text-red-400"}`}>
            {result.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
