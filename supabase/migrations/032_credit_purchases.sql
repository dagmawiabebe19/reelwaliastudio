-- Credit purchases paid through Stripe. Run 031 first. Apply manually in Supabase SQL Editor.
-- Safe to run more than once. Existing balances and ledger entries are not changed.

BEGIN;

CREATE TABLE IF NOT EXISTS public.credit_purchases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  stripe_session_id TEXT NOT NULL UNIQUE,
  stripe_payment_intent TEXT NOT NULL UNIQUE,
  credits INTEGER NOT NULL CHECK (credits > 0),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  -- What Stripe has sent back so far, and whether the bank is disputing the payment.
  refunded_cents INTEGER NOT NULL DEFAULT 0,
  disputed BOOLEAN NOT NULL DEFAULT false,
  -- Credits taken back because of a refund or dispute.
  credits_removed INTEGER NOT NULL DEFAULT 0,
  livemode BOOLEAN NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS credit_purchases_user_idx
  ON public.credit_purchases (user_id, created_at DESC);

ALTER TABLE public.credit_purchases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.credit_purchases FROM anon, authenticated;
GRANT ALL ON public.credit_purchases TO service_role;

-- Records a payment and adds its credits together. True the first time, false for a repeat.
CREATE OR REPLACE FUNCTION public.record_credit_purchase(
  p_user_id UUID,
  p_session_id TEXT,
  p_payment_intent TEXT,
  p_credits INTEGER,
  p_amount_cents INTEGER,
  p_livemode BOOLEAN
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  INSERT INTO public.credit_purchases (
    user_id, stripe_session_id, stripe_payment_intent, credits, amount_cents, livemode
  )
  VALUES (p_user_id, p_session_id, p_payment_intent, p_credits, p_amount_cents, p_livemode)
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    RETURN false;
  END IF;

  PERFORM public.grant_credits(
    p_user_id, p_credits, 'purchase', 'purchase:' || v_id,
    jsonb_build_object('amount_cents', p_amount_cents, 'livemode', p_livemode)
  );
  RETURN true;
END;
$$;

-- Takes back (or returns) credits so they match the refund and dispute state. Repeats do nothing.
-- NULL leaves that part as it was. False when the payment isn't recorded here.
CREATE OR REPLACE FUNCTION public.settle_credit_purchase(
  p_payment_intent TEXT,
  p_refunded_cents INTEGER DEFAULT NULL,
  p_disputed BOOLEAN DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.credit_purchases%ROWTYPE;
  v_refunded INTEGER;
  v_disputed BOOLEAN;
  v_removed INTEGER;
  v_change INTEGER;
  v_available INTEGER;
  v_reserved INTEGER;
BEGIN
  SELECT * INTO v_row
  FROM public.credit_purchases
  WHERE stripe_payment_intent = p_payment_intent
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- Stripe's refund total only grows, so an old message arriving late changes nothing.
  v_refunded := LEAST(v_row.amount_cents, GREATEST(v_row.refunded_cents, COALESCE(p_refunded_cents, 0)));
  v_disputed := COALESCE(p_disputed, v_row.disputed);
  v_removed := CASE
    WHEN v_disputed THEN v_row.credits
    ELSE CEIL(v_row.credits::NUMERIC * v_refunded / v_row.amount_cents)::INTEGER
  END;
  v_change := v_row.credits_removed - v_removed;

  UPDATE public.credit_purchases
  SET refunded_cents = v_refunded, disputed = v_disputed, credits_removed = v_removed, updated_at = now()
  WHERE id = v_row.id;

  IF v_change <> 0 THEN
    PERFORM public.ensure_credit_balance_row(v_row.user_id);
    SELECT available, reserved INTO v_available, v_reserved
    FROM public.credit_balances
    WHERE user_id = v_row.user_id
    FOR UPDATE;

    -- Below zero when the credits were already used. New work then waits for a top-up.
    INSERT INTO public.credit_ledger (user_id, amount, balance_after, type, status, reference, metadata)
    VALUES (
      v_row.user_id, v_change, v_available + v_change + v_reserved, 'adjustment', 'settled',
      'purchase:' || v_row.id,
      jsonb_build_object('refunded_cents', v_refunded, 'disputed', v_disputed)
    );
    UPDATE public.credit_balances
    SET available = v_available + v_change, updated_at = now()
    WHERE user_id = v_row.user_id;
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.record_credit_purchase(UUID, TEXT, TEXT, INTEGER, INTEGER, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_credit_purchase(TEXT, INTEGER, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_credit_purchase(UUID, TEXT, TEXT, INTEGER, INTEGER, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_credit_purchase(TEXT, INTEGER, BOOLEAN) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
