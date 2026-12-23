-- Server-side job queue for paid video work (shots and episode exports).
-- Idempotent: safe to run more than once in the Supabase SQL Editor.
-- Must be applied BEFORE deploying the code that uses it.

BEGIN;

-- Which video model a shot uses. NULL = studio default (HappyWan).
ALTER TABLE public.scenes ADD COLUMN IF NOT EXISTS video_model text;

CREATE TABLE IF NOT EXISTS public.video_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('take', 'export')),
  -- SET NULL (not CASCADE): a deleted take must still settle its credits.
  take_id UUID REFERENCES public.takes (id) ON DELETE SET NULL,
  export_id UUID REFERENCES public.episode_exports (id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  params JSONB NOT NULL,
  state TEXT NOT NULL DEFAULT 'reserving' CHECK (
    state IN ('reserving', 'queued', 'submitting', 'submitted', 'finalizing', 'succeeded', 'failed')
  ),
  provider_job_id TEXT,
  provider_endpoint TEXT,
  reservation_id UUID,
  estimate_credits INTEGER NOT NULL DEFAULT 0,
  estimate_usd NUMERIC(10, 4) NOT NULL DEFAULT 0,
  actual_usd NUMERIC(10, 4),
  last_error TEXT,
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  claimed_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  last_checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One paid job per take / export, ever.
CREATE UNIQUE INDEX IF NOT EXISTS idx_video_jobs_take ON public.video_jobs (take_id) WHERE take_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_video_jobs_export ON public.video_jobs (export_id) WHERE export_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_video_jobs_provider_job
  ON public.video_jobs (provider, provider_job_id) WHERE provider_job_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_video_jobs_open
  ON public.video_jobs (state, created_at) WHERE state NOT IN ('succeeded', 'failed');

DROP TRIGGER IF EXISTS set_video_jobs_updated_at ON public.video_jobs;
CREATE TRIGGER set_video_jobs_updated_at
  BEFORE UPDATE ON public.video_jobs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Server only: params hold storage paths read with the service role, so no user may write them.
ALTER TABLE public.video_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.video_jobs FROM anon, authenticated;
GRANT ALL ON public.video_jobs TO service_role;

-- Atomically claim queued jobs without exceeding a provider's concurrency limit,
-- even when several server instances run at the same time.
CREATE OR REPLACE FUNCTION public.claim_video_jobs(p_provider text, p_max_active integer)
RETURNS SETOF public.video_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_slots integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('video_jobs:' || p_provider));

  SELECT p_max_active - count(*) INTO v_slots
  FROM public.video_jobs
  WHERE provider = p_provider AND state IN ('submitting', 'submitted');

  IF v_slots <= 0 THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.video_jobs
  SET state = 'submitting', claimed_at = now()
  WHERE id IN (
    SELECT id FROM public.video_jobs
    WHERE provider = p_provider AND state = 'queued' AND available_at <= now()
    ORDER BY created_at
    LIMIT v_slots
    FOR UPDATE SKIP LOCKED
  )
  RETURNING *;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_video_jobs(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_video_jobs(text, integer) TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
