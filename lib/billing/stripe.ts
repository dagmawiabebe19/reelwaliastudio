import "server-only";

import Stripe from "stripe";
import { isMissingTable } from "@/lib/credits/limits";
import { createAdminClient } from "@/lib/supabase/admin";

/** Marks our payments, in case the Stripe account is also used for something else. */
export const STRIPE_APP = "reelwalia-studio";

const secretKey = () => process.env.STRIPE_SECRET_KEY?.trim() ?? "";
export const webhookSecret = () => process.env.STRIPE_WEBHOOK_SECRET?.trim() ?? "";

export function getStripe(): Stripe | null {
  return secretKey() ? new Stripe(secretKey()) : null;
}

export function isTestMode(): boolean {
  return /^(sk|rk)_test_/.test(secretKey());
}

/** Nothing can be bought until both keys are set and the database can record the payment. */
export async function purchasesReady(): Promise<boolean> {
  if (!secretKey() || !webhookSecret()) return false;
  const { error } = await createAdminClient().from("credit_purchases").select("id").limit(1);
  if (error && !isMissingTable(error)) console.error("[billing] could not read purchases", error.message);
  return !error;
}
