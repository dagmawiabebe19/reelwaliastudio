import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { purchaseStore } from "@/lib/billing/store";
import { getStripe, STRIPE_APP, webhookSecret } from "@/lib/billing/stripe";
import { handleStripeEvent } from "@/lib/billing/webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Stripe says a payment, refund or dispute happened. Credits only ever change here, never from a page. */
export async function POST(request: Request) {
  const stripe = getStripe();
  if (!stripe || !webhookSecret()) return NextResponse.json({ error: "Not set up" }, { status: 503 });

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      await request.text(),
      request.headers.get("stripe-signature") ?? "",
      webhookSecret(),
    );
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    return NextResponse.json({ result: await handleStripeEvent(event, STRIPE_APP, purchaseStore(stripe)) });
  } catch (error) {
    // Stripe sends it again for a few days after an error.
    console.error("[billing] webhook failed", { event: event.id, type: event.type, error: String(error) });
    return NextResponse.json({ error: "Could not be processed" }, { status: 500 });
  }
}
