-- "Make episode": one approved run makes every missing clip and joins them on the server.
-- Also: spending limits each user can edit.
-- Idempotent: safe to run more than once in the Supabase SQL Editor.

BEGIN;

CREATE TABLE IF NOT EXISTS public.episode_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  episode_id UUID NOT NULL REFERENCES public.episodes (id) ON DELETE CASCADE,
  series_id UUID NOT NULL REFERENCES public.series (id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'making' CHECK (status IN ('making', 'joining', 'done', 'attention')),
  -- [{ sceneId, title, takeId, retried, error }]
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  estimate_usd NUMERIC(10, 4) NOT NULL DEFAULT 0,
  export_id UUID REFERENCES public.episode_exports (id) ON DELETE SET NULL,
  message TEXT,
  -- Only one server at a time may move a run forward.
  locked_until TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- A double click can never start (or pay for) two runs of the same episode.
CREATE UNIQUE INDEX IF NOT EXISTS idx_episode_runs_active
  ON public.episode_runs (episode_id) WHERE status IN ('making', 'joining');
CREATE INDEX IF NOT EXISTS idx_episode_runs_latest
  ON public.episode_runs (episode_id, created_at DESC);

DROP TRIGGER IF EXISTS set_episode_runs_updated_at ON public.episode_runs;
CREATE TRIGGER set_episode_runs_updated_at
  BEFORE UPDATE ON public.episode_runs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.studio_limits (
  user_id UUID PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  per_episode_usd NUMERIC(10, 2) NOT NULL DEFAULT 12 CHECK (per_episode_usd > 0),
  per_month_usd NUMERIC(10, 2) NOT NULL DEFAULT 100 CHECK (per_month_usd > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Server only: the app checks who you are before reading or writing these.
ALTER TABLE public.episode_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.episode_runs, public.studio_limits FROM anon, authenticated;
GRANT ALL ON public.episode_runs, public.studio_limits TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
