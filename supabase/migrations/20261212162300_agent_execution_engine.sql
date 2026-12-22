-- Additive storage required by the bounded agent execution and approval flow.
-- Apply only after the AEVON control-plane migrations are present.
BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.agent_runs') IS NULL THEN
    RAISE EXCEPTION
      'public.agent_runs is missing; apply the AEVON control-plane migration first';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'agent_runs'
       AND column_name = 'usage'
       AND data_type <> 'jsonb'
  ) OR EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'agent_runs'
       AND column_name = 'execution_context'
       AND data_type <> 'jsonb'
  ) OR EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'agent_runs'
       AND column_name = 'cancelled_at'
       AND data_type <> 'timestamp with time zone'
  ) THEN
    RAISE EXCEPTION
      'An agent_runs execution column has an unexpected type; inspect the schema before applying this migration';
  END IF;
END;
$preflight$;

ALTER TABLE public.agent_runs
  ADD COLUMN IF NOT EXISTS usage jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS execution_context jsonb,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;

DO $constraints$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_constraint AS existing_constraint
     WHERE existing_constraint.conrelid = 'public.agent_runs'::regclass
       AND existing_constraint.conname = 'aevon_db_agent_runs_usage_check'
       AND regexp_replace(
             regexp_replace(
               lower(pg_get_constraintdef(existing_constraint.oid, true)),
               '[[:space:]()]',
               '',
               'g'
             ),
             '::text|notvalid$',
             '',
             'g'
           ) <> 'checkjsonb_typeof(usage)=''object'''
  ) THEN
    RAISE EXCEPTION
      'Constraint aevon_db_agent_runs_usage_check exists with an unexpected definition';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.agent_runs'::regclass
       AND conname = 'aevon_db_agent_runs_usage_check'
  ) THEN
    ALTER TABLE public.agent_runs
      ADD CONSTRAINT aevon_db_agent_runs_usage_check
      CHECK (jsonb_typeof(usage) = 'object') NOT VALID;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM pg_constraint AS existing_constraint
     WHERE existing_constraint.conrelid = 'public.agent_runs'::regclass
       AND existing_constraint.conname = 'aevon_db_agent_runs_execution_context_check'
       AND regexp_replace(
             regexp_replace(
               lower(pg_get_constraintdef(existing_constraint.oid, true)),
               '[[:space:]()]',
               '',
               'g'
             ),
             '::text|notvalid$',
             '',
             'g'
           ) <> 'checkexecution_contextisnullorjsonb_typeof(execution_context)=''object'''
  ) THEN
    RAISE EXCEPTION
      'Constraint aevon_db_agent_runs_execution_context_check exists with an unexpected definition';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.agent_runs'::regclass
       AND conname = 'aevon_db_agent_runs_execution_context_check'
  ) THEN
    ALTER TABLE public.agent_runs
      ADD CONSTRAINT aevon_db_agent_runs_execution_context_check
      CHECK (execution_context IS NULL OR jsonb_typeof(execution_context) = 'object') NOT VALID;
  END IF;
END;
$constraints$;

COMMIT;
