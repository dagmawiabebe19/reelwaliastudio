-- Security fix: stop signed-in users from making themselves admin or approving themselves.
-- Apply manually in Supabase SQL Editor. Safe to run more than once.
--
-- The guards from 013 and 019 ran as SECURITY DEFINER, so inside them current_user was
-- always the function's owner (postgres) and every change was let through. They now run
-- as the person making the change. Changes from the SQL Editor and the server still work.

BEGIN;

CREATE OR REPLACE FUNCTION public.protect_profiles_is_admin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NEW.is_admin IS DISTINCT FROM OLD.is_admin
    AND current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'is_admin is read-only';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_profiles_approval()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF (
    NEW.approval_status IS DISTINCT FROM OLD.approval_status
    OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
    OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
  ) AND current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'approval_status is read-only';
  END IF;
  RETURN NEW;
END;
$$;

-- Only the server may move credits. REVOKE ... FROM PUBLIC alone leaves any direct grants.
REVOKE ALL ON FUNCTION public.grant_credits(UUID, INTEGER, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_credits(UUID, INTEGER, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.commit_reservation(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_reservation(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ensure_credit_balance_row(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.credit_reservation_is_open(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_credits(UUID, INTEGER, TEXT, TEXT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_credits(UUID, INTEGER, TEXT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.commit_reservation(UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_reservation(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.ensure_credit_balance_row(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.credit_reservation_is_open(UUID) TO service_role;

COMMIT;
