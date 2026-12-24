"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getStripe, isTestMode, purchasesReady, STRIPE_APP } from "@/lib/billing/stripe";
import { isAdmin } from "@/lib/auth/isAdmin";
import { requireApprovedAppAccess } from "@/lib/auth/requireApprovedAppAccess";
import { findPack } from "@/lib/credits/packs";
import { formatCredits } from "@/lib/credits/format";
import { checkRateLimit } from "@/lib/rate-limit";

/** Opens Stripe's own payment page. Card details never reach the Studio. */
export async function buyCreditsAction(
  _previous: { error: string } | null,
  form: FormData,
): Promise<{ error: string }> {
  const user = await requireApprovedAppAccess();
  const pack = findPack(form.get("pack"));
  if (!pack) return { error: "Choose a credit pack." };
  const stripe = getStripe();
  if (!stripe || !(await purchasesReady())) return { error: "Buying credits isn't open yet." };
  // Admins never need credits, so they can only try it with Stripe's test cards.
  if (!isTestMode() && (await isAdmin(user.id))) return { error: "Admin accounts don't need credits." };
  if (!checkRateLimit(`buy-credits:${user.id}`, 6, 60_000).ok) {
    return { error: "Too many requests. Wait a minute and try again." };
  }

  let url: string | null;
  try {
    const site = await siteUrl();
    const metadata = { app: STRIPE_APP, pack: pack.id, credits: String(pack.credits), cents: String(pack.cents) };
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      client_reference_id: user.id,
      ...(user.email ? { customer_email: user.email } : {}),
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: pack.cents,
            product_data: { name: `${formatCredits(pack.credits)} ReelWalia Studio credits` },
          },
        },
      ],
      metadata,
      payment_intent_data: { metadata },
      success_url: `${site}/credits?paid=1`,
      cancel_url: `${site}/credits`,
    });
    url = session.url;
  } catch (error) {
    console.error("[billing] checkout could not start", String(error));
    return { error: "The payment page could not be opened. Try again." };
  }
  if (!url) return { error: "The payment page could not be opened. Try again." };
  redirect(url);
}

async function siteUrl(): Promise<string> {
  const saved = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (saved) return saved.replace(/\/$/, "");
  const host = (await headers()).get("host");
  return host?.startsWith("localhost") ? `http://${host}` : `https://${host}`;
}
