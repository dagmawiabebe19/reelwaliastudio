"use client";

import { useActionState } from "react";
import { saveLimitsAction } from "@/app/(app)/credits/limits-action";
import { Button } from "@/components/ui/Button";
import type { SpendLimits } from "@/lib/credits/spend-math";

export function LimitsForm({ limits }: { limits: SpendLimits }) {
  const [result, save, pending] = useActionState(saveLimitsAction, null);
  return (
    <form action={save} className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
        {(
          [
            ["episode", "Per episode, clips only ($)", limits.perEpisodeUsd],
            ["month", "Per month, everything ($)", limits.perMonthUsd],
          ] as const
        ).map(([name, label, value]) => (
          <label key={name} className="flex flex-col justify-end text-sm text-muted">
            {label}
            <input
              key={value}
              className="studio-input mt-1"
              name={name}
              type="number"
              min="1"
              step="0.01"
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
