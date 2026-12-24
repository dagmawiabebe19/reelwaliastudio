import "server-only";

import type Stripe from "stripe";
import { STRIPE_APP } from "@/lib/billing/stripe";
import type { PurchaseStore } from "@/lib/billing/webhook";
import { createAdminClient } from "@/lib/supabase/admin";

export function purchaseStore(stripe: Stripe): PurchaseStore {
  return {
    async record(input) {
      const { data, error } = await createAdminClient().rpc("record_credit_purchase", {
        p_user_id: input.userId,
        p_session_id: input.sessionId,
        p_payment_intent: input.paymentIntent,
        p_credits: input.credits,
        p_amount_cents: input.amountCents,
        p_livemode: input.livemode,
      });
      if (error) throw new Error(`The payment could not be recorded: ${error.message}`);
      return Boolean(data);
    },
    async settle(paymentIntent, change) {
      const { data, error } = await createAdminClient().rpc("settle_credit_purchase", {
        p_payment_intent: paymentIntent,
        p_refunded_cents: change.refundedCents ?? null,
        p_disputed: change.disputed ?? null,
      });
      if (error) throw new Error(`The refund could not be recorded: ${error.message}`);
      return Boolean(data);
    },
    async isOurs(chargeId) {
      return (await stripe.charges.retrieve(chargeId)).metadata?.app === STRIPE_APP;
    },
  };
}
