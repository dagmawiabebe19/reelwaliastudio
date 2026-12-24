-- Timecoded review notes (yours and Exec note's), and the lessons the Studio learns from them.
-- Idempotent: safe to run more than once in the Supabase SQL Editor.

BEGIN;

-- One review per finished film. The primary key makes sure a film is never reviewed (or paid for) twice.
CREATE TABLE IF NOT EXISTS public.film_reviews (
  export_id UUID PRIMARY KEY REFERENCES public.episode_exports (id) ON DELETE CASCADE,
  episode_id UUID NOT NULL REFERENCES public.episodes (id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'checking', 'done', 'skipped')),
  cost_usd NUMERIC(10, 4) NOT NULL DEFAULT 0,
  claimed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_film_reviews_waiting
  ON public.film_reviews (created_at) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS idx_film_reviews_episode ON public.film_reviews (episode_id);

CREATE TABLE IF NOT EXISTS public.review_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  episode_id UUID NOT NULL REFERENCES public.episodes (id) ON DELETE CASCADE,
  export_id UUID REFERENCES public.episode_exports (id) ON DELETE SET NULL,
  scene_id UUID REFERENCES public.scenes (id) ON DELETE SET NULL,
  run_id UUID REFERENCES public.episode_runs (id) ON DELETE SET NULL,
  -- Stays the same for the life of the note, so "redo note 3" always means the same thing.
  number INTEGER NOT NULL,
  author TEXT NOT NULL CHECK (author IN ('you', 'exec')),
  at_seconds NUMERIC(8, 2) NOT NULL CHECK (at_seconds >= 0),
  -- Seconds into the shot, so the note still fits if earlier shots change length.
  shot_seconds NUMERIC(8, 2) NOT NULL DEFAULT 0 CHECK (shot_seconds >= 0),
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  fix TEXT,
  -- What a redo changes: the shot, a new score, the score's volume, or nothing (a reminder only).
  target TEXT NOT NULL DEFAULT 'shot' CHECK (target IN ('shot', 'music', 'quieter', 'louder', 'none')),
  -- What kind of problem Exec note found.
  topic TEXT CHECK (topic IN ('story', 'costume', 'dialogue', 'cast', 'place', 'picture', 'edit', 'sound')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'redoing', 'redone', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Set once this note has been turned into lessons.
  learned_at TIMESTAMPTZ,
  UNIQUE (episode_id, number)
);
CREATE INDEX IF NOT EXISTS idx_review_notes_unlearned
  ON public.review_notes (updated_at) WHERE learned_at IS NULL;

-- What the Studio has learned from past notes. Used every time it writes, films, scores or checks an episode.
CREATE TABLE IF NOT EXISTS public.studio_lessons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  -- Empty means every show.
  series_id UUID REFERENCES public.series (id) ON DELETE CASCADE,
  area TEXT NOT NULL CHECK (area IN ('story', 'shot', 'music', 'ignore')),
  rule TEXT NOT NULL CHECK (char_length(rule) BETWEEN 1 AND 300),
  -- How many notes taught this.
  times INTEGER NOT NULL DEFAULT 1,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  -- You edited it, so the Studio never rewrites it.
  edited BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_studio_lessons_user ON public.studio_lessons (user_id, active);
DROP TRIGGER IF EXISTS set_studio_lessons_updated_at ON public.studio_lessons;
CREATE TRIGGER set_studio_lessons_updated_at
  BEFORE UPDATE ON public.studio_lessons
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS set_review_notes_updated_at ON public.review_notes;
CREATE TRIGGER set_review_notes_updated_at
  BEFORE UPDATE ON public.review_notes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Server only: the app checks who you are before reading or writing these.
ALTER TABLE public.film_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.review_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_lessons ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.film_reviews, public.review_notes, public.studio_lessons FROM anon, authenticated;
GRANT ALL ON public.film_reviews, public.review_notes, public.studio_lessons TO service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
