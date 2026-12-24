"use client";

import { useActionState } from "react";
import { buyCreditsAction } from "@/app/(app)/credits/buy-action";
import { formatCredits } from "@/lib/credits/format";
import { CREDIT_PACKS } from "@/lib/credits/packs";

export function BuyCredits({ testMode }: { testMode: boolean }) {
  const [result, buy, pending] = useActionState(buyCreditsAction, null);
  return (
    <form action={buy} className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {CREDIT_PACKS.map((pack) => (
          <button
            key={pack.id}
            type="submit"
            name="pack"
            value={pack.id}
            disabled={pending}
            className="focus-ring rounded-lg border border-border p-3 text-left hover:bg-surface-elevated disabled:opacity-50"
          >
            <span className="block text-base font-semibold text-foreground">{formatCredits(pack.credits)}</span>
            <span className="block text-sm text-muted">credits for ${pack.cents / 100}</span>
          </button>
        ))}
      </div>
      <p className="text-sm text-muted">
        {testMode
          ? "Test mode: use Stripe's test card. No real money moves."
          : "One payment, no subscription. Credits don't expire. You pay on Stripe's secure page."}
      </p>
      {result ? (
        <p role="alert" className="text-sm text-red-400">
          {result.error}
        </p>
      ) : null}
    </form>
  );
}
