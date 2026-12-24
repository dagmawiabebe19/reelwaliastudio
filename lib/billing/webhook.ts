import type Stripe from "stripe";

/** The database calls a Stripe message can lead to. Passed in, so tests need no network. */
export type PurchaseStore = {
  /** True the first time a payment is recorded, false for a repeat. */
  record(input: {
    userId: string;
    sessionId: string;
    paymentIntent: string;
    credits: number;
    amountCents: number;
    livemode: boolean;
  }): Promise<boolean>;
  /** False when the payment isn't recorded. */
  settle(paymentIntent: string, change: { refundedCents?: number; disputed?: boolean }): Promise<boolean>;
  /** Whether a charge came from this app. */
  isOurs(chargeId: string): Promise<boolean>;
};

const idOf = (value: string | { id: string } | null | undefined): string | null =>
  typeof value === "string" ? value : (value?.id ?? null);

/** Acts on one verified Stripe message. Throws when Stripe should send it again later. */
export async function handleStripeEvent(event: Stripe.Event, app: string, store: PurchaseStore): Promise<string> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object;
      if (session.metadata?.app !== app) return "not ours";
      // Bank payments finish later and send a second message.
      if (session.payment_status !== "paid") return "not paid yet";
      const paymentIntent = idOf(session.payment_intent);
      const userId = session.client_reference_id;
      const credits = Number(session.metadata.credits);
      const amountCents = session.amount_subtotal ?? 0;
      if (
        !paymentIntent ||
        !userId ||
        !Number.isInteger(credits) ||
        credits <= 0 ||
        session.currency !== "usd" ||
        amountCents !== Number(session.metadata.cents) ||
        !(amountCents > 0)
      ) {
        throw new Error(`Payment ${session.id} doesn't match a credit pack.`);
      }
      const added = await store.record({
        userId,
        sessionId: session.id,
        paymentIntent,
        credits,
        // With tax on top, a full refund is the whole amount paid.
        amountCents: session.amount_total ?? amountCents,
        livemode: session.livemode,
      });
      return added ? "credits added" : "already added";
    }
    case "charge.refunded": {
      const charge = event.data.object;
      return settle(charge.id, idOf(charge.payment_intent), { refundedCents: charge.amount_refunded }, store);
    }
    case "charge.dispute.created":
    case "charge.dispute.closed": {
      const dispute = event.data.object;
      // Credits go back only when the bank decides for us.
      const disputed = !["won", "warning_closed", "warning_needs_response", "warning_under_review"].includes(
        dispute.status,
      );
      return settle(idOf(dispute.charge), idOf(dispute.payment_intent), { disputed }, store);
    }
    default:
      return "ignored";
  }
}

async function settle(
  chargeId: string | null,
  paymentIntent: string | null,
  change: { refundedCents?: number; disputed?: boolean },
  store: PurchaseStore,
): Promise<string> {
  if (!paymentIntent || !chargeId) return "ignored";
  if (await store.settle(paymentIntent, change)) return "credits corrected";
  if (!(await store.isOurs(chargeId))) return "not ours";
  // It arrived before the payment itself was saved.
  throw new Error(`Payment ${paymentIntent} is not recorded yet.`);
}
