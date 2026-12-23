-- New series from one idea, clip quality checks, and a continuous score mixed under each episode.
-- Idempotent: safe to run more than once in the Supabase SQL Editor.
-- Must be applied BEFORE deploying the code that uses it.

BEGIN;

-- The show's look, colour, music, sound and episode outline, reused by every episode.
ALTER TABLE public.series ADD COLUMN IF NOT EXISTS bible JSONB;

-- How much this run may spend remaking clips that fail the quality check. Approved with the price.
ALTER TABLE public.episode_runs ADD COLUMN IF NOT EXISTS remake_usd NUMERIC(10, 4) NOT NULL DEFAULT 0;

-- Music and room sound use the same pay-once queue as clips.
ALTER TABLE public.video_jobs DROP CONSTRAINT IF EXISTS video_jobs_kind_check;
ALTER TABLE public.video_jobs
  ADD CONSTRAINT video_jobs_kind_check CHECK (kind IN ('take', 'export', 'sound'));

-- One check per clip. The primary key makes sure a clip is never checked (or paid for) twice.
CREATE TABLE IF NOT EXISTS public.clip_checks (
  take_id UUID PRIMARY KEY REFERENCES public.takes (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'checking' CHECK (status IN ('checking', 'done', 'skipped')),
  serious BOOLEAN NOT NULL DEFAULT FALSE,
  problems JSONB NOT NULL DEFAULT '[]'::jsonb,
  fix TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Sound and final mix for one joined episode.
CREATE TABLE IF NOT EXISTS public.film_finishes (
  export_id UUID PRIMARY KEY REFERENCES public.episode_exports (id) ON DELETE CASCADE,
  episode_id UUID NOT NULL REFERENCES public.episodes (id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'sound', 'mixing', 'done', 'failed')),
  raw_bucket TEXT NOT NULL,
  raw_path TEXT NOT NULL,
  raw_asset_id UUID NOT NULL REFERENCES public.assets (id) ON DELETE CASCADE,
  plan JSONB NOT NULL,
  -- [{ jobId, role, startSeconds, seconds, path }]
  tracks JSONB NOT NULL DEFAULT '[]'::jsonb,
  attempts INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  claimed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_film_finishes_open
  ON public.film_finishes (created_at) WHERE status IN ('new', 'sound', 'mixing');
CREATE INDEX IF NOT EXISTS idx_film_finishes_episode
  ON public.film_finishes (episode_id, created_at DESC);

-- Server only: these hold storage paths read with the service role.
ALTER TABLE public.clip_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.film_finishes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.clip_checks, public.film_finishes FROM anon, authenticated;
GRANT ALL ON public.clip_checks, public.film_finishes TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
