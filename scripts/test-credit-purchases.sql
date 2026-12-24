-- Checks migrations 031 and 032 on a throwaway LOCAL database with two users. Rolls back.
-- psql -v ON_ERROR_STOP=1 -v a=<user id> -v b=<user id> -f scripts/test-credit-purchases.sql
BEGIN;
SELECT set_config('t.a', :'a', true), set_config('t.b', :'b', true);
DO $$
DECLARE
  a UUID := current_setting('t.a'); b UUID := current_setting('t.b');
  start_at INTEGER; now_at INTEGER; project UUID; n INTEGER;
BEGIN
  PERFORM ensure_credit_balance_row(a);
  SELECT available INTO start_at FROM credit_balances WHERE user_id = a;

  ASSERT record_credit_purchase(a, 'cs_1', 'pi_1', 1000, 10000, false), 'first payment is recorded';
  ASSERT NOT record_credit_purchase(a, 'cs_1', 'pi_1', 1000, 10000, false), 'a repeat is not';
  SELECT available INTO now_at FROM credit_balances WHERE user_id = a;
  ASSERT now_at = start_at + 1000, 'credits added once';

  ASSERT settle_credit_purchase('pi_1', 2500, NULL);
  ASSERT settle_credit_purchase('pi_1', 2500, NULL);
  ASSERT settle_credit_purchase('pi_1', 1000, NULL), 'an old message changes nothing';
  SELECT available INTO now_at FROM credit_balances WHERE user_id = a;
  ASSERT now_at = start_at + 750, 'part refund takes back a quarter, once';

  PERFORM settle_credit_purchase('pi_1', NULL, true);
  SELECT available INTO now_at FROM credit_balances WHERE user_id = a;
  ASSERT now_at = start_at, 'a dispute takes back the rest';
  PERFORM settle_credit_purchase('pi_1', NULL, false);
  SELECT available INTO now_at FROM credit_balances WHERE user_id = a;
  ASSERT now_at = start_at + 750, 'winning it gives them back';
  ASSERT NOT settle_credit_purchase('pi_unknown', 100, NULL), 'unknown payment';

  UPDATE credit_balances SET available = 0 WHERE user_id = a;
  PERFORM settle_credit_purchase('pi_1', 10000, NULL);
  SELECT available INTO now_at FROM credit_balances WHERE user_id = a;
  ASSERT now_at = -750, 'used credits leave the balance below zero';

  INSERT INTO projects (owner_id, name) VALUES (a, 'A only') RETURNING id INTO project;
  PERFORM set_config('t.project', project::text, true);
END $$;

-- Now as the other signed-in user.
SELECT set_config('request.jwt.claims', json_build_object('sub', :'b', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE n INTEGER; a UUID := current_setting('t.a'); b UUID := current_setting('t.b');
BEGIN
  SELECT count(*) INTO n FROM projects WHERE owner_id = a;
  ASSERT n = 0, 'another creator''s project is hidden';
  UPDATE projects SET name = 'taken' WHERE id = current_setting('t.project')::uuid;
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 0, 'and can''t be changed';
  SELECT count(*) INTO n FROM credit_ledger WHERE user_id = a;
  ASSERT n = 0, 'another creator''s credits are hidden';
  BEGIN
    PERFORM count(*) FROM credit_purchases;
    ASSERT false, 'purchases are server only';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM record_credit_purchase(b, 'cs_2', 'pi_2', 1000, 10000, false);
    ASSERT false, 'a user can''t give themselves credits';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE profiles SET is_admin = true WHERE id = b;
  EXCEPTION WHEN OTHERS THEN NULL; END;
  SELECT count(*) INTO n FROM profiles WHERE id = b AND is_admin;
  ASSERT n = 0, 'a user can''t become admin';
END $$;
ROLLBACK;
SELECT 'all purchase and privacy checks passed' AS result;
