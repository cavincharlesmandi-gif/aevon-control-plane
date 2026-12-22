BEGIN;

ALTER TABLE public.agent_runs
  ADD COLUMN IF NOT EXISTS error_message text;

COMMIT;
