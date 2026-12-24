import Link from "next/link";
import { CreditBalanceBadge } from "@/components/credits/CreditBalanceBadge";
import { LedgerTable } from "@/components/credits/LedgerTable";
import { LimitsForm } from "@/components/credits/LimitsForm";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/lib/auth/getUser";
import { isAdmin } from "@/lib/auth/isAdmin";
import { getBalance, getLedgerHistory } from "@/lib/credits";
import { LegalLinks } from "@/components/legal/LegalLinks";
import { BuyCredits } from "@/components/credits/BuyCredits";
import { isTestMode, purchasesReady } from "@/lib/billing/stripe";
import { formatPrice, type PriceUnit } from "@/lib/credits/price";
import { usdAsCredits } from "@/lib/credits/spend-math";
import { getMonthSpendUsd, getSpendLimits } from "@/lib/credits/limits";

export default async function CreditsPage({ searchParams }: { searchParams: Promise<{ paid?: string }> }) {
  const user = await requireUser();
  const [balance, ledger, userIsAdmin, limits, monthUsd, canBuy, { paid }] = await Promise.all([
    getBalance(user.id),
    getLedgerHistory(user.id, 50),
    isAdmin(user.id),
    getSpendLimits(user.id),
    getMonthSpendUsd(user.id),
    purchasesReady(),
    searchParams,
  ]);
  const unit: PriceUnit = userIsAdmin ? "usd" : "credits";
  const show = (usd: number) => formatPrice(unit, userIsAdmin ? usd : usdAsCredits(usd));
  const used = Math.min(100, (monthUsd / limits.perMonthUsd) * 100);

  return (
    <div className="max-w-2xl space-y-8">
      <PageHeader
        title="Credits"
        actions={
          <CreditBalanceBadge
            available={balance.available}
            reserved={balance.reserved}
            adminMode={userIsAdmin}
          />
        }
      />

      {paid ? (
        <p role="status" className="rounded-lg border border-border bg-surface-elevated p-4 text-sm text-foreground">
          Thank you. Your credits are added when Stripe confirms the payment, usually within a minute. Refresh this page
          to see them.
        </p>
      ) : null}

      {/* Admins never need credits, so they only see this to try it with a test card. */}
      {canBuy && (!userIsAdmin || isTestMode()) ? (
        <section className="space-y-3 rounded-lg border border-border bg-surface p-4">
          <h2 className="text-base font-semibold text-foreground">Buy credits</h2>
          <BuyCredits testMode={isTestMode()} />
        </section>
      ) : userIsAdmin ? null : (
        <p className="text-sm text-muted">
          Buying credits isn&apos;t open yet. If you need more, contact the person who invited you.
        </p>
      )}

      <section className="space-y-5 rounded-lg border border-border bg-surface p-4">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            About {show(monthUsd)} of {show(limits.perMonthUsd)} spent this month
          </h2>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-elevated" aria-hidden>
            <div className="h-full bg-accent" style={{ width: `${used}%` }} />
          </div>
          <p className="mt-2 text-sm text-muted">
            The Studio stops before going over your limits.
          </p>
        </div>
        <LimitsForm limits={limits} unit={unit} />
      </section>

      {ledger.length ? (
        <section>
          <h2 className="mb-3 text-base font-semibold text-foreground">Recent activity</h2>
          <LedgerTable entries={ledger.slice(0, 8)} admin={userIsAdmin} />
          {ledger.length > 8 ? (
            <details className="mt-3">
              <summary className="focus-ring mb-3 inline-block cursor-pointer rounded text-sm text-muted hover:text-foreground">
                Show more
              </summary>
              <LedgerTable entries={ledger.slice(8)} admin={userIsAdmin} />
            </details>
          ) : null}
        </section>
      ) : null}

      {userIsAdmin ? (
        <Link href="/admin/usage" className="inline-block text-sm text-muted hover:text-foreground">
          Usage by account
        </Link>
      ) : null}
      <LegalLinks />
    </div>
  );
}
