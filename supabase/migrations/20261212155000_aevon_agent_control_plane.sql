-- Aevon agent control-plane schema.
-- Additive only: this migration never drops tables, columns, or data.
-- Run inspect_aevon_schema.sql first. Known legacy profile policies are
-- validated and replaced; compatible owner policies on agents and agent_runs
-- are preserved. Unknown or unsafe policies and incompatible constraints stop
-- the migration for manual reconciliation.

BEGIN;

DO $preflight$
DECLARE
  target record;
  relation_oid oid;
  relation_kind "char";
  key_type oid;
  owner_type oid;
  primary_columns text[];
  has_invalid_key_data boolean;
  policy_row record;
  normalized_using text;
  normalized_check text;
  existing_name text;
  expected record;
  column_type oid;
  column_number smallint;
BEGIN
  FOR target IN
    SELECT *
    FROM (VALUES
      ('profiles', 'id', 'id'),
      ('agents', 'id', 'user_id'),
      ('agent_runs', 'id', 'user_id'),
      ('agent_tools', 'id', 'user_id'),
      ('agent_run_steps', 'id', 'user_id'),
      ('agent_approvals', 'id', 'user_id'),
      ('agent_memory', 'id', 'user_id'),
      ('audit_logs', 'id', 'user_id'),
      ('user_settings', 'user_id', 'user_id')
    ) AS targets(table_name, key_column, owner_column)
  LOOP
    relation_oid := to_regclass(format('public.%I', target.table_name));
    IF relation_oid IS NULL THEN
      CONTINUE;
    END IF;

    SELECT relkind
      INTO relation_kind
      FROM pg_class
     WHERE oid = relation_oid;

    IF relation_kind NOT IN ('r', 'p') THEN
      RAISE EXCEPTION
        'public.% is not a regular or partitioned table; inspect it before applying this migration',
        target.table_name;
    END IF;

    SELECT atttypid
      INTO key_type
      FROM pg_attribute
     WHERE attrelid = relation_oid
       AND attname = target.key_column
       AND attnum > 0
       AND NOT attisdropped;

    IF key_type IS DISTINCT FROM 'uuid'::regtype THEN
      RAISE EXCEPTION
        'public.%.% must already exist as uuid; inspect the table and adapt the migration without converting existing data',
        target.table_name, target.key_column;
    END IF;

    IF target.owner_column <> target.key_column THEN
      SELECT atttypid
        INTO owner_type
        FROM pg_attribute
       WHERE attrelid = relation_oid
         AND attname = target.owner_column
         AND attnum > 0
         AND NOT attisdropped;

      IF owner_type IS DISTINCT FROM 'uuid'::regtype THEN
        RAISE EXCEPTION
          'public.%.% must already exist as uuid; inspect the table and adapt the migration without converting existing data',
          target.table_name, target.owner_column;
      END IF;
    END IF;

    SELECT array_agg(attribute.attname::text ORDER BY key_column.ordinality)
      INTO primary_columns
      FROM pg_index AS index_info
      CROSS JOIN LATERAL unnest(index_info.indkey)
        WITH ORDINALITY AS key_column(attnum, ordinality)
      JOIN pg_attribute AS attribute
        ON attribute.attrelid = index_info.indrelid
       AND attribute.attnum = key_column.attnum
     WHERE index_info.indrelid = relation_oid
       AND index_info.indisprimary
       AND key_column.ordinality <= index_info.indnkeyatts;

    IF primary_columns IS NOT NULL
       AND primary_columns <> ARRAY[target.key_column]::text[] THEN
      RAISE EXCEPTION
        'public.% has a primary key other than (%); inspect and reconcile it manually',
        target.table_name, target.key_column;
    END IF;

    IF primary_columns IS NULL THEN
      EXECUTE format(
        'SELECT EXISTS (SELECT 1 FROM public.%I WHERE %I IS NULL) OR EXISTS (SELECT 1 FROM public.%I GROUP BY %I HAVING count(*) > 1)',
        target.table_name, target.key_column, target.table_name, target.key_column
      )
      INTO has_invalid_key_data;
      IF has_invalid_key_data THEN
        RAISE EXCEPTION
          'public.%.% contains NULL or duplicate values and cannot safely become the primary key',
          target.table_name, target.key_column;
      END IF;
    END IF;

    FOR policy_row IN
      SELECT policyname, permissive, roles, cmd, qual, with_check
        FROM pg_policies
       WHERE schemaname = 'public'
         AND tablename = target.table_name
    LOOP
      normalized_using := regexp_replace(
        lower(coalesce(policy_row.qual, '')),
        '[[:space:]()]',
        '',
        'g'
      );
      normalized_check := regexp_replace(
        lower(coalesce(policy_row.with_check, '')),
        '[[:space:]()]',
        '',
        'g'
      );

      IF target.table_name = 'profiles'
         AND policy_row.policyname = 'Allow public select profiles' THEN
        IF policy_row.permissive <> 'PERMISSIVE'
           OR policy_row.roles <> ARRAY['public']::name[]
           OR policy_row.cmd <> 'SELECT'
           OR normalized_using <> 'true'
           OR policy_row.with_check IS NOT NULL THEN
          RAISE EXCEPTION
            'Legacy policy "Allow public select profiles" has changed; inspect it before applying this migration';
        END IF;
      ELSIF target.table_name = 'profiles'
         AND policy_row.policyname = 'Allow user update own profile' THEN
        IF policy_row.permissive <> 'PERMISSIVE'
           OR policy_row.roles <> ARRAY['public']::name[]
           OR policy_row.cmd <> 'UPDATE'
           OR normalized_using NOT IN ('auth.uid=id', 'id=auth.uid')
           OR policy_row.with_check IS NOT NULL THEN
          RAISE EXCEPTION
            'Legacy policy "Allow user update own profile" has changed; inspect it before applying this migration';
        END IF;
      ELSIF target.table_name = 'agent_runs' THEN
        IF policy_row.permissive IS DISTINCT FROM 'PERMISSIVE' THEN
          RAISE EXCEPTION
            'Policy % on public.agent_runs must be PERMISSIVE',
            policy_row.policyname;
        END IF;

        IF policy_row.roles IS DISTINCT FROM ARRAY['authenticated']::name[] THEN
          RAISE EXCEPTION
            'Policy % on public.agent_runs must target only authenticated',
            policy_row.policyname;
        END IF;

        IF policy_row.cmd IS NULL
           OR policy_row.cmd NOT IN ('SELECT', 'INSERT', 'UPDATE') THEN
          RAISE EXCEPTION
            'Policy % on public.agent_runs has unsupported command %',
            policy_row.policyname, policy_row.cmd;
        END IF;

        IF policy_row.cmd = 'SELECT' THEN
          IF normalized_using NOT IN (
               'user_id=auth.uid',
               'auth.uid=user_id',
               'selectauth.uidasuid=user_id'
             ) THEN
            RAISE EXCEPTION
              'SELECT policy % on public.agent_runs must use the owner-only USING condition',
              policy_row.policyname;
          END IF;

          IF policy_row.with_check IS NOT NULL THEN
            RAISE EXCEPTION
              'SELECT policy % on public.agent_runs must not define WITH CHECK',
              policy_row.policyname;
          END IF;
        ELSIF policy_row.cmd = 'INSERT' THEN
          IF policy_row.qual IS NOT NULL THEN
            RAISE EXCEPTION
              'INSERT policy % on public.agent_runs must not define USING',
              policy_row.policyname;
          END IF;

          IF normalized_check NOT IN (
               'user_id=auth.uid',
               'auth.uid=user_id',
               'selectauth.uidasuid=user_id'
             ) THEN
            RAISE EXCEPTION
              'INSERT policy % on public.agent_runs must use the owner-only WITH CHECK condition',
              policy_row.policyname;
          END IF;
        ELSIF policy_row.cmd = 'UPDATE' THEN
          IF normalized_using NOT IN (
               'user_id=auth.uid',
               'auth.uid=user_id',
               'selectauth.uidasuid=user_id'
             ) THEN
            RAISE EXCEPTION
              'UPDATE policy % on public.agent_runs must use the owner-only USING condition',
              policy_row.policyname;
          END IF;

          IF normalized_check NOT IN (
               'user_id=auth.uid',
               'auth.uid=user_id',
               'selectauth.uidasuid=user_id'
             ) THEN
            RAISE EXCEPTION
              'UPDATE policy % on public.agent_runs must use the owner-only WITH CHECK condition',
              policy_row.policyname;
          END IF;
        END IF;
      ELSIF target.table_name IN ('profiles', 'agents') THEN
        IF policy_row.permissive <> 'PERMISSIVE'
           OR policy_row.roles <> ARRAY['authenticated']::name[]
           OR NOT (
             (
               policy_row.cmd = 'SELECT'
               AND normalized_using IN (
                 CASE WHEN target.table_name = 'profiles' THEN 'id=auth.uid' ELSE 'user_id=auth.uid' END,
                 CASE WHEN target.table_name = 'profiles' THEN 'auth.uid=id' ELSE 'auth.uid=user_id' END
               )
               AND policy_row.with_check IS NULL
             )
             OR (
               target.table_name <> 'profiles'
               AND
               policy_row.cmd = 'INSERT'
               AND policy_row.qual IS NULL
               AND normalized_check IN (
                 'user_id=auth.uid',
                 'auth.uid=user_id'
               )
             )
             OR (
               policy_row.cmd = 'UPDATE'
               AND normalized_using IN (
                 CASE WHEN target.table_name = 'profiles' THEN 'id=auth.uid' ELSE 'user_id=auth.uid' END,
                 CASE WHEN target.table_name = 'profiles' THEN 'auth.uid=id' ELSE 'auth.uid=user_id' END
               )
               AND normalized_check IN (
                 CASE WHEN target.table_name = 'profiles' THEN 'id=auth.uid' ELSE 'user_id=auth.uid' END,
                 CASE WHEN target.table_name = 'profiles' THEN 'auth.uid=id' ELSE 'auth.uid=user_id' END
               )
             )
             OR (
               target.table_name = 'agents'
               AND policy_row.cmd = 'DELETE'
               AND normalized_using IN ('user_id=auth.uid', 'auth.uid=user_id')
               AND policy_row.with_check IS NULL
             )
           ) THEN
          RAISE EXCEPTION
            'Policy % on public.% is not an authenticated owner-only policy; inspect it before applying this migration',
            policy_row.policyname, target.table_name;
        END IF;
      ELSE
        RAISE EXCEPTION
          'Policy % already exists on public.%; inspect it before applying this migration',
          policy_row.policyname, target.table_name;
      END IF;
    END LOOP;
  END LOOP;

  FOR expected IN
    SELECT *
    FROM (VALUES
      ('profiles', 'id', 'FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('agents', 'user_id', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('agent_runs', 'user_id', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('agent_runs', 'agent_id', 'FOREIGN KEY (agent_id) REFERENCES public.agents(id) ON DELETE SET NULL'),
      ('agent_tools', 'user_id', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('agent_tools', 'agent_id', 'FOREIGN KEY (agent_id) REFERENCES public.agents(id) ON DELETE CASCADE'),
      ('agent_run_steps', 'user_id', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('agent_run_steps', 'agent_run_id', 'FOREIGN KEY (agent_run_id) REFERENCES public.agent_runs(id) ON DELETE CASCADE'),
      ('agent_approvals', 'user_id', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('agent_approvals', 'agent_run_id', 'FOREIGN KEY (agent_run_id) REFERENCES public.agent_runs(id) ON DELETE CASCADE'),
      ('agent_approvals', 'approver_id', 'FOREIGN KEY (approver_id) REFERENCES auth.users(id) ON DELETE SET NULL'),
      ('agent_approvals', 'decided_by', 'FOREIGN KEY (decided_by) REFERENCES auth.users(id) ON DELETE SET NULL'),
      ('agent_memory', 'user_id', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('agent_memory', 'agent_id', 'FOREIGN KEY (agent_id) REFERENCES public.agents(id) ON DELETE CASCADE'),
      ('audit_logs', 'user_id', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('audit_logs', 'actor_id', 'FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE SET NULL'),
      ('user_settings', 'user_id', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE')
    ) AS expected_foreign_keys(table_name, column_name, definition)
  LOOP
    relation_oid := to_regclass(format('public.%I', expected.table_name));
    IF relation_oid IS NULL THEN
      CONTINUE;
    END IF;

    SELECT attnum
      INTO column_number
      FROM pg_attribute
     WHERE attrelid = relation_oid
       AND attname = expected.column_name
       AND attnum > 0
       AND NOT attisdropped;

    IF column_number IS NULL THEN
      CONTINUE;
    END IF;

    SELECT constraint_info.conname
      INTO existing_name
      FROM pg_constraint AS constraint_info
     WHERE constraint_info.conrelid = relation_oid
       AND constraint_info.contype = 'f'
       AND column_number = ANY(constraint_info.conkey)
       AND regexp_replace(
             regexp_replace(
               regexp_replace(
                 lower(pg_get_constraintdef(constraint_info.oid, true)),
                 'public\.',
                 '',
                 'g'
               ),
               '[[:space:]"]',
               '',
               'g'
             ),
             'notvalid$',
             '',
             'g'
           ) <> regexp_replace(
             regexp_replace(
               regexp_replace(lower(expected.definition), 'public\.', '', 'g'),
               '[[:space:]"]',
               '',
               'g'
             ),
             'notvalid$',
             '',
             'g'
           )
     LIMIT 1;

    IF existing_name IS NOT NULL THEN
      RAISE EXCEPTION
        'public.%.% participates in incompatible foreign key %; inspect its definition and reconcile before applying this migration',
        expected.table_name, expected.column_name, existing_name;
    END IF;
  END LOOP;

  FOR expected IN
    SELECT *
    FROM (VALUES
      ('profiles', 'display_name', 'text'::regtype),
      ('profiles', 'avatar_url', 'text'::regtype),
      ('profiles', 'created_at', 'timestamptz'::regtype),
      ('profiles', 'updated_at', 'timestamptz'::regtype),
      ('agents', 'name', 'text'::regtype),
      ('agents', 'description', 'text'::regtype),
      ('agents', 'system_prompt', 'text'::regtype),
      ('agents', 'model', 'text'::regtype),
      ('agents', 'status', 'text'::regtype),
      ('agents', 'config', 'jsonb'::regtype),
      ('agents', 'created_at', 'timestamptz'::regtype),
      ('agents', 'updated_at', 'timestamptz'::regtype),
      ('agent_runs', 'agent_id', 'uuid'::regtype),
      ('agent_runs', 'prompt', 'text'::regtype),
      ('agent_runs', 'model', 'text'::regtype),
      ('agent_runs', 'status', 'text'::regtype),
      ('agent_runs', 'steps', 'jsonb'::regtype),
      ('agent_runs', 'output', 'text'::regtype),
      ('agent_runs', 'error', 'text'::regtype),
      ('agent_runs', 'started_at', 'timestamptz'::regtype),
      ('agent_runs', 'completed_at', 'timestamptz'::regtype),
      ('agent_runs', 'created_at', 'timestamptz'::regtype),
      ('agent_runs', 'updated_at', 'timestamptz'::regtype),
      ('agent_tools', 'tool_key', 'text'::regtype),
      ('agent_tools', 'display_name', 'text'::regtype),
      ('agent_tools', 'description', 'text'::regtype),
      ('agent_tools', 'config', 'jsonb'::regtype),
      ('agent_tools', 'enabled', 'boolean'::regtype),
      ('agent_tools', 'created_at', 'timestamptz'::regtype),
      ('agent_tools', 'updated_at', 'timestamptz'::regtype),
      ('agent_run_steps', 'sequence_no', 'integer'::regtype),
      ('agent_run_steps', 'step_type', 'text'::regtype),
      ('agent_run_steps', 'status', 'text'::regtype),
      ('agent_run_steps', 'message', 'text'::regtype),
      ('agent_run_steps', 'text_content', 'text'::regtype),
      ('agent_run_steps', 'data', 'jsonb'::regtype),
      ('agent_run_steps', 'started_at', 'timestamptz'::regtype),
      ('agent_run_steps', 'completed_at', 'timestamptz'::regtype),
      ('agent_run_steps', 'created_at', 'timestamptz'::regtype),
      ('agent_run_steps', 'updated_at', 'timestamptz'::regtype),
      ('agent_approvals', 'approver_id', 'uuid'::regtype),
      ('agent_approvals', 'requested_action', 'text'::regtype),
      ('agent_approvals', 'context', 'jsonb'::regtype),
      ('agent_approvals', 'status', 'text'::regtype),
      ('agent_approvals', 'decision_note', 'text'::regtype),
      ('agent_approvals', 'decided_by', 'uuid'::regtype),
      ('agent_approvals', 'requested_at', 'timestamptz'::regtype),
      ('agent_approvals', 'decided_at', 'timestamptz'::regtype),
      ('agent_approvals', 'created_at', 'timestamptz'::regtype),
      ('agent_approvals', 'updated_at', 'timestamptz'::regtype),
      ('agent_memory', 'memory_key', 'text'::regtype),
      ('agent_memory', 'memory_type', 'text'::regtype),
      ('agent_memory', 'content', 'jsonb'::regtype),
      ('agent_memory', 'metadata', 'jsonb'::regtype),
      ('agent_memory', 'expires_at', 'timestamptz'::regtype),
      ('agent_memory', 'created_at', 'timestamptz'::regtype),
      ('agent_memory', 'updated_at', 'timestamptz'::regtype),
      ('audit_logs', 'actor_id', 'uuid'::regtype),
      ('audit_logs', 'action', 'text'::regtype),
      ('audit_logs', 'resource_type', 'text'::regtype),
      ('audit_logs', 'resource_id', 'uuid'::regtype),
      ('audit_logs', 'details', 'jsonb'::regtype),
      ('audit_logs', 'created_at', 'timestamptz'::regtype),
      ('user_settings', 'settings', 'jsonb'::regtype),
      ('user_settings', 'created_at', 'timestamptz'::regtype),
      ('user_settings', 'updated_at', 'timestamptz'::regtype)
    ) AS expected_columns(table_name, column_name, expected_type)
  LOOP
    relation_oid := to_regclass(format('public.%I', expected.table_name));
    IF relation_oid IS NULL THEN
      CONTINUE;
    END IF;

    SELECT atttypid
      INTO column_type
      FROM pg_attribute
     WHERE attrelid = relation_oid
       AND attname = expected.column_name
       AND attnum > 0
       AND NOT attisdropped;

    IF FOUND AND column_type <> expected.expected_type THEN
      RAISE EXCEPTION
        'public.%.% has type %, expected %; inspect and adapt this migration rather than converting existing data',
        expected.table_name, expected.column_name, column_type::regtype, expected.expected_type;
    END IF;
  END LOOP;

  SELECT c.relname
    INTO existing_name
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relname LIKE 'aevon_db_%'
   LIMIT 1;

  IF existing_name IS NOT NULL THEN
    RAISE EXCEPTION
      'public.% already exists; inspect it before applying this migration',
      existing_name;
  END IF;

  SELECT conname
    INTO existing_name
    FROM pg_constraint
   WHERE conname LIKE 'aevon_db_%'
   LIMIT 1;

  IF existing_name IS NOT NULL THEN
    RAISE EXCEPTION
      'Constraint % already exists; inspect it before applying this migration',
      existing_name;
  END IF;

  IF to_regprocedure('public.aevon_db_set_updated_at()') IS NOT NULL
     OR to_regprocedure('public.aevon_db_decide_approval(uuid,text,text)') IS NOT NULL THEN
    RAISE EXCEPTION
      'An Aevon migration helper function already exists; inspect it before applying this migration';
  END IF;
END;
$preflight$;

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid CONSTRAINT aevon_db_profiles_pkey PRIMARY KEY,
  display_name text,
  avatar_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT aevon_db_profiles_display_name_check
    CHECK (display_name IS NULL OR (btrim(display_name) <> '' AND char_length(display_name) <= 100)),
  CONSTRAINT aevon_db_profiles_avatar_url_check
    CHECK (avatar_url IS NULL OR char_length(avatar_url) <= 2048),
  CONSTRAINT aevon_db_profiles_auth_fk
    FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.agents (
  id uuid CONSTRAINT aevon_db_agents_pkey PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  description text,
  system_prompt text NOT NULL DEFAULT '',
  model text,
  status text NOT NULL DEFAULT 'draft',
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT aevon_db_agents_name_check
    CHECK (btrim(name) <> '' AND char_length(name) <= 120),
  CONSTRAINT aevon_db_agents_status_check
    CHECK (status IN ('draft', 'active', 'paused', 'archived')),
  CONSTRAINT aevon_db_agents_config_check
    CHECK (jsonb_typeof(config) = 'object'),
  CONSTRAINT aevon_db_agents_user_fk
    FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.agent_runs (
  id uuid CONSTRAINT aevon_db_agent_runs_pkey PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  agent_id uuid,
  prompt text NOT NULL,
  model text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  output text,
  error text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT aevon_db_agent_runs_status_check
    CHECK (status IN ('queued', 'running', 'awaiting_approval', 'completed', 'failed', 'cancelled')),
  CONSTRAINT aevon_db_agent_runs_steps_check
    CHECK (jsonb_typeof(steps) = 'array'),
  CONSTRAINT aevon_db_agent_runs_time_check
    CHECK (completed_at IS NULL OR started_at IS NULL OR completed_at >= started_at),
  CONSTRAINT aevon_db_agent_runs_user_fk
    FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  CONSTRAINT aevon_db_agent_runs_agent_fk
    FOREIGN KEY (agent_id) REFERENCES public.agents(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.agent_tools (
  id uuid CONSTRAINT aevon_db_agent_tools_pkey PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  tool_key text NOT NULL,
  display_name text NOT NULL,
  description text,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT aevon_db_agent_tools_key_check
    CHECK (btrim(tool_key) <> '' AND char_length(tool_key) <= 120),
  CONSTRAINT aevon_db_agent_tools_name_check
    CHECK (btrim(display_name) <> '' AND char_length(display_name) <= 120),
  CONSTRAINT aevon_db_agent_tools_config_check
    CHECK (jsonb_typeof(config) = 'object'),
  CONSTRAINT aevon_db_agent_tools_user_fk
    FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  CONSTRAINT aevon_db_agent_tools_agent_fk
    FOREIGN KEY (agent_id) REFERENCES public.agents(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.agent_run_steps (
  id uuid CONSTRAINT aevon_db_agent_run_steps_pkey PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  agent_run_id uuid NOT NULL,
  sequence_no integer NOT NULL,
  step_type text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  message text,
  text_content text,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT aevon_db_agent_run_steps_sequence_check CHECK (sequence_no >= 0),
  CONSTRAINT aevon_db_agent_run_steps_type_check CHECK (btrim(step_type) <> ''),
  CONSTRAINT aevon_db_agent_run_steps_status_check
    CHECK (status IN ('queued', 'running', 'awaiting_approval', 'completed', 'failed', 'cancelled', 'skipped')),
  CONSTRAINT aevon_db_agent_run_steps_data_check
    CHECK (jsonb_typeof(data) = 'object'),
  CONSTRAINT aevon_db_agent_run_steps_user_fk
    FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  CONSTRAINT aevon_db_agent_run_steps_run_fk
    FOREIGN KEY (agent_run_id) REFERENCES public.agent_runs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.agent_approvals (
  id uuid CONSTRAINT aevon_db_agent_approvals_pkey PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  agent_run_id uuid NOT NULL,
  approver_id uuid,
  requested_action text NOT NULL,
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending',
  decision_note text,
  decided_by uuid,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT aevon_db_agent_approvals_action_check
    CHECK (btrim(requested_action) <> '' AND char_length(requested_action) <= 500),
  CONSTRAINT aevon_db_agent_approvals_context_check
    CHECK (jsonb_typeof(context) = 'object'),
  CONSTRAINT aevon_db_agent_approvals_status_check
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  CONSTRAINT aevon_db_agent_approvals_decision_check
    CHECK ((status = 'pending' AND decided_at IS NULL) OR (status <> 'pending' AND decided_at IS NOT NULL)),
  CONSTRAINT aevon_db_agent_approvals_user_fk
    FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  CONSTRAINT aevon_db_agent_approvals_run_fk
    FOREIGN KEY (agent_run_id) REFERENCES public.agent_runs(id) ON DELETE CASCADE,
  CONSTRAINT aevon_db_agent_approvals_approver_fk
    FOREIGN KEY (approver_id) REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT aevon_db_agent_approvals_decided_by_fk
    FOREIGN KEY (decided_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.agent_memory (
  id uuid CONSTRAINT aevon_db_agent_memory_pkey PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  memory_key text NOT NULL,
  memory_type text NOT NULL DEFAULT 'fact',
  content jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT aevon_db_agent_memory_key_check
    CHECK (btrim(memory_key) <> '' AND char_length(memory_key) <= 200),
  CONSTRAINT aevon_db_agent_memory_type_check
    CHECK (btrim(memory_type) <> '' AND char_length(memory_type) <= 80),
  CONSTRAINT aevon_db_agent_memory_metadata_check
    CHECK (jsonb_typeof(metadata) = 'object'),
  CONSTRAINT aevon_db_agent_memory_user_fk
    FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  CONSTRAINT aevon_db_agent_memory_agent_fk
    FOREIGN KEY (agent_id) REFERENCES public.agents(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid CONSTRAINT aevon_db_audit_logs_pkey PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  actor_id uuid,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id uuid,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT aevon_db_audit_logs_action_check
    CHECK (btrim(action) <> '' AND char_length(action) <= 120),
  CONSTRAINT aevon_db_audit_logs_resource_type_check
    CHECK (btrim(resource_type) <> '' AND char_length(resource_type) <= 120),
  CONSTRAINT aevon_db_audit_logs_details_check
    CHECK (jsonb_typeof(details) = 'object'),
  CONSTRAINT aevon_db_audit_logs_user_fk
    FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  CONSTRAINT aevon_db_audit_logs_actor_fk
    FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.user_settings (
  user_id uuid CONSTRAINT aevon_db_user_settings_pkey PRIMARY KEY,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT aevon_db_user_settings_settings_check
    CHECK (jsonb_typeof(settings) = 'object'),
  CONSTRAINT aevon_db_user_settings_auth_fk
    FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

-- Fill in schema fields missing from compatible pre-existing tables only.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS display_name text,
  ADD COLUMN IF NOT EXISTS avatar_url text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.agents
  ADD COLUMN IF NOT EXISTS name text,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS system_prompt text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS model text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.agent_runs
  ADD COLUMN IF NOT EXISTS agent_id uuid,
  ADD COLUMN IF NOT EXISTS prompt text,
  ADD COLUMN IF NOT EXISTS model text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'queued',
  ADD COLUMN IF NOT EXISTS steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS output text,
  ADD COLUMN IF NOT EXISTS error text,
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.agent_tools
  ADD COLUMN IF NOT EXISTS user_id uuid,
  ADD COLUMN IF NOT EXISTS agent_id uuid,
  ADD COLUMN IF NOT EXISTS tool_key text,
  ADD COLUMN IF NOT EXISTS display_name text,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.agent_run_steps
  ADD COLUMN IF NOT EXISTS user_id uuid,
  ADD COLUMN IF NOT EXISTS agent_run_id uuid,
  ADD COLUMN IF NOT EXISTS sequence_no integer,
  ADD COLUMN IF NOT EXISTS step_type text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'queued',
  ADD COLUMN IF NOT EXISTS message text,
  ADD COLUMN IF NOT EXISTS text_content text,
  ADD COLUMN IF NOT EXISTS data jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.agent_approvals
  ADD COLUMN IF NOT EXISTS user_id uuid,
  ADD COLUMN IF NOT EXISTS agent_run_id uuid,
  ADD COLUMN IF NOT EXISTS approver_id uuid,
  ADD COLUMN IF NOT EXISTS requested_action text,
  ADD COLUMN IF NOT EXISTS context jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS decision_note text,
  ADD COLUMN IF NOT EXISTS decided_by uuid,
  ADD COLUMN IF NOT EXISTS requested_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS decided_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.agent_memory
  ADD COLUMN IF NOT EXISTS user_id uuid,
  ADD COLUMN IF NOT EXISTS agent_id uuid,
  ADD COLUMN IF NOT EXISTS memory_key text,
  ADD COLUMN IF NOT EXISTS memory_type text NOT NULL DEFAULT 'fact',
  ADD COLUMN IF NOT EXISTS content jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS user_id uuid,
  ADD COLUMN IF NOT EXISTS actor_id uuid,
  ADD COLUMN IF NOT EXISTS action text,
  ADD COLUMN IF NOT EXISTS resource_type text,
  ADD COLUMN IF NOT EXISTS resource_id uuid,
  ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Add primary keys where a compatible existing table did not yet have one.
DO $primary_keys$
DECLARE
  target record;
  relation_oid oid;
BEGIN
  FOR target IN
    SELECT *
    FROM (VALUES
      ('profiles', 'id'),
      ('agents', 'id'),
      ('agent_runs', 'id'),
      ('agent_tools', 'id'),
      ('agent_run_steps', 'id'),
      ('agent_approvals', 'id'),
      ('agent_memory', 'id'),
      ('audit_logs', 'id'),
      ('user_settings', 'user_id')
    ) AS targets(table_name, key_column)
  LOOP
    relation_oid := to_regclass(format('public.%I', target.table_name));
    IF NOT EXISTS (
      SELECT 1 FROM pg_index
       WHERE indrelid = relation_oid
         AND indisprimary
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT aevon_db_%I_pkey PRIMARY KEY (%I)',
        target.table_name, target.table_name, target.key_column
      );
    END IF;
  END LOOP;
END;
$primary_keys$;

DO $id_defaults$
DECLARE
  current_table text;
BEGIN
  FOREACH current_table IN ARRAY ARRAY[
    'agents',
    'agent_runs',
    'agent_tools',
    'agent_run_steps',
    'agent_approvals',
    'agent_memory',
    'audit_logs'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1
        FROM information_schema.columns AS existing_column
       WHERE existing_column.table_schema = 'public'
         AND existing_column.table_name = current_table
         AND existing_column.column_name = 'id'
         AND existing_column.column_default IS NOT NULL
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ALTER COLUMN id SET DEFAULT gen_random_uuid()',
        current_table
      );
    END IF;
  END LOOP;
END;
$id_defaults$;

-- Add foreign keys to compatible pre-existing tables without validating legacy rows.
DO $foreign_keys$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT *
    FROM (VALUES
      ('profiles', 'aevon_db_profiles_auth_fk', 'FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('agents', 'aevon_db_agents_user_fk', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('agent_runs', 'aevon_db_agent_runs_user_fk', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('agent_runs', 'aevon_db_agent_runs_agent_fk', 'FOREIGN KEY (agent_id) REFERENCES public.agents(id) ON DELETE SET NULL'),
      ('agent_tools', 'aevon_db_agent_tools_user_fk', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('agent_tools', 'aevon_db_agent_tools_agent_fk', 'FOREIGN KEY (agent_id) REFERENCES public.agents(id) ON DELETE CASCADE'),
      ('agent_run_steps', 'aevon_db_agent_run_steps_user_fk', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('agent_run_steps', 'aevon_db_agent_run_steps_run_fk', 'FOREIGN KEY (agent_run_id) REFERENCES public.agent_runs(id) ON DELETE CASCADE'),
      ('agent_approvals', 'aevon_db_agent_approvals_user_fk', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('agent_approvals', 'aevon_db_agent_approvals_run_fk', 'FOREIGN KEY (agent_run_id) REFERENCES public.agent_runs(id) ON DELETE CASCADE'),
      ('agent_approvals', 'aevon_db_agent_approvals_approver_fk', 'FOREIGN KEY (approver_id) REFERENCES auth.users(id) ON DELETE SET NULL'),
      ('agent_approvals', 'aevon_db_agent_approvals_decided_by_fk', 'FOREIGN KEY (decided_by) REFERENCES auth.users(id) ON DELETE SET NULL'),
      ('agent_memory', 'aevon_db_agent_memory_user_fk', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('agent_memory', 'aevon_db_agent_memory_agent_fk', 'FOREIGN KEY (agent_id) REFERENCES public.agents(id) ON DELETE CASCADE'),
      ('audit_logs', 'aevon_db_audit_logs_user_fk', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE'),
      ('audit_logs', 'aevon_db_audit_logs_actor_fk', 'FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE SET NULL'),
      ('user_settings', 'aevon_db_user_settings_auth_fk', 'FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE')
    ) AS constraints(table_name, constraint_name, definition)
  LOOP
    IF NOT EXISTS (
      SELECT 1
        FROM pg_constraint AS existing_constraint
       WHERE existing_constraint.conrelid =
             to_regclass(format('public.%I', item.table_name))
         AND existing_constraint.contype = 'f'
         AND regexp_replace(
               regexp_replace(
                 regexp_replace(
                   lower(pg_get_constraintdef(existing_constraint.oid, true)),
                   'public\.',
                   '',
                   'g'
                 ),
                 '[[:space:]"]',
                 '',
                 'g'
               ),
               'notvalid$',
               '',
               'g'
             ) = regexp_replace(
               regexp_replace(
                 regexp_replace(lower(item.definition), 'public\.', '', 'g'),
                 '[[:space:]"]',
                 '',
                 'g'
               ),
               'notvalid$',
               '',
               'g'
             )
    ) THEN
      IF EXISTS (
        SELECT 1
          FROM pg_constraint AS existing_constraint
         WHERE existing_constraint.conrelid =
               to_regclass(format('public.%I', item.table_name))
           AND existing_constraint.conname = item.constraint_name
      ) THEN
        RAISE EXCEPTION
          'Constraint % already exists with a different definition',
          item.constraint_name;
      END IF;
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I %s NOT VALID',
        item.table_name, item.constraint_name, item.definition
      );
    END IF;
  END LOOP;
END;
$foreign_keys$;

-- Enforce required shape for new writes while retaining legacy rows for review.
DO $checks$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT *
    FROM (VALUES
      ('profiles', 'aevon_db_profiles_display_name_check', 'display_name IS NULL OR (btrim(display_name) <> '''' AND char_length(display_name) <= 100)'),
      ('profiles', 'aevon_db_profiles_avatar_url_check', 'avatar_url IS NULL OR char_length(avatar_url) <= 2048'),
      ('profiles', 'aevon_db_profiles_timestamps_required', 'created_at IS NOT NULL AND updated_at IS NOT NULL'),
      ('agents', 'aevon_db_agents_user_required', 'user_id IS NOT NULL'),
      ('agents', 'aevon_db_agents_name_check', 'name IS NOT NULL AND btrim(name) <> '''' AND char_length(name) <= 120'),
      ('agents', 'aevon_db_agents_required_fields', 'system_prompt IS NOT NULL AND status IS NOT NULL AND config IS NOT NULL AND created_at IS NOT NULL AND updated_at IS NOT NULL'),
      ('agents', 'aevon_db_agents_status_check', 'status IS NOT NULL AND status IN (''draft'', ''active'', ''paused'', ''archived'')'),
      ('agents', 'aevon_db_agents_config_check', 'config IS NOT NULL AND jsonb_typeof(config) = ''object'''),
      ('agent_runs', 'aevon_db_agent_runs_user_required', 'user_id IS NOT NULL'),
      ('agent_runs', 'aevon_db_agent_runs_prompt_required', 'prompt IS NOT NULL'),
      ('agent_runs', 'aevon_db_agent_runs_model_required', 'model IS NOT NULL'),
      ('agent_runs', 'aevon_db_agent_runs_required_fields', 'status IS NOT NULL AND steps IS NOT NULL AND created_at IS NOT NULL AND updated_at IS NOT NULL'),
      ('agent_runs', 'aevon_db_agent_runs_status_check', 'status IS NOT NULL AND status IN (''queued'', ''running'', ''awaiting_approval'', ''completed'', ''failed'', ''cancelled'')'),
      ('agent_runs', 'aevon_db_agent_runs_steps_check', 'steps IS NOT NULL AND jsonb_typeof(steps) = ''array'''),
      ('agent_runs', 'aevon_db_agent_runs_time_check', 'completed_at IS NULL OR started_at IS NULL OR completed_at >= started_at'),
      ('agent_tools', 'aevon_db_agent_tools_owner_required', 'user_id IS NOT NULL AND agent_id IS NOT NULL'),
      ('agent_tools', 'aevon_db_agent_tools_key_check', 'tool_key IS NOT NULL AND btrim(tool_key) <> '''' AND char_length(tool_key) <= 120'),
      ('agent_tools', 'aevon_db_agent_tools_name_check', 'display_name IS NOT NULL AND btrim(display_name) <> '''' AND char_length(display_name) <= 120'),
      ('agent_tools', 'aevon_db_agent_tools_required_fields', 'config IS NOT NULL AND enabled IS NOT NULL AND created_at IS NOT NULL AND updated_at IS NOT NULL'),
      ('agent_tools', 'aevon_db_agent_tools_config_check', 'config IS NOT NULL AND jsonb_typeof(config) = ''object'''),
      ('agent_run_steps', 'aevon_db_agent_run_steps_owner_required', 'user_id IS NOT NULL AND agent_run_id IS NOT NULL'),
      ('agent_run_steps', 'aevon_db_agent_run_steps_sequence_check', 'sequence_no IS NOT NULL AND sequence_no >= 0'),
      ('agent_run_steps', 'aevon_db_agent_run_steps_type_check', 'step_type IS NOT NULL AND btrim(step_type) <> '''''),
      ('agent_run_steps', 'aevon_db_agent_run_steps_required_fields', 'status IS NOT NULL AND data IS NOT NULL AND created_at IS NOT NULL AND updated_at IS NOT NULL'),
      ('agent_run_steps', 'aevon_db_agent_run_steps_status_check', 'status IS NOT NULL AND status IN (''queued'', ''running'', ''awaiting_approval'', ''completed'', ''failed'', ''cancelled'', ''skipped'')'),
      ('agent_run_steps', 'aevon_db_agent_run_steps_data_check', 'data IS NOT NULL AND jsonb_typeof(data) = ''object'''),
      ('agent_approvals', 'aevon_db_agent_approvals_owner_required', 'user_id IS NOT NULL AND agent_run_id IS NOT NULL'),
      ('agent_approvals', 'aevon_db_agent_approvals_action_check', 'requested_action IS NOT NULL AND btrim(requested_action) <> '''' AND char_length(requested_action) <= 500'),
      ('agent_approvals', 'aevon_db_agent_approvals_required_fields', 'context IS NOT NULL AND status IS NOT NULL AND requested_at IS NOT NULL AND created_at IS NOT NULL AND updated_at IS NOT NULL'),
      ('agent_approvals', 'aevon_db_agent_approvals_context_check', 'context IS NOT NULL AND jsonb_typeof(context) = ''object'''),
      ('agent_approvals', 'aevon_db_agent_approvals_status_check', 'status IS NOT NULL AND status IN (''pending'', ''approved'', ''rejected'', ''cancelled'')'),
      ('agent_approvals', 'aevon_db_agent_approvals_decision_check', '(status = ''pending'' AND decided_at IS NULL) OR (status <> ''pending'' AND decided_at IS NOT NULL)'),
      ('agent_memory', 'aevon_db_agent_memory_owner_required', 'user_id IS NOT NULL AND agent_id IS NOT NULL'),
      ('agent_memory', 'aevon_db_agent_memory_key_check', 'memory_key IS NOT NULL AND btrim(memory_key) <> '''' AND char_length(memory_key) <= 200'),
      ('agent_memory', 'aevon_db_agent_memory_type_check', 'memory_type IS NOT NULL AND btrim(memory_type) <> '''' AND char_length(memory_type) <= 80'),
      ('agent_memory', 'aevon_db_agent_memory_required_fields', 'content IS NOT NULL AND metadata IS NOT NULL AND created_at IS NOT NULL AND updated_at IS NOT NULL'),
      ('agent_memory', 'aevon_db_agent_memory_content_check', 'content IS NOT NULL'),
      ('agent_memory', 'aevon_db_agent_memory_metadata_check', 'metadata IS NOT NULL AND jsonb_typeof(metadata) = ''object'''),
      ('audit_logs', 'aevon_db_audit_logs_owner_required', 'user_id IS NOT NULL'),
      ('audit_logs', 'aevon_db_audit_logs_action_check', 'action IS NOT NULL AND btrim(action) <> '''' AND char_length(action) <= 120'),
      ('audit_logs', 'aevon_db_audit_logs_resource_type_check', 'resource_type IS NOT NULL AND btrim(resource_type) <> '''' AND char_length(resource_type) <= 120'),
      ('audit_logs', 'aevon_db_audit_logs_required_fields', 'details IS NOT NULL AND created_at IS NOT NULL'),
      ('audit_logs', 'aevon_db_audit_logs_details_check', 'details IS NOT NULL AND jsonb_typeof(details) = ''object'''),
      ('user_settings', 'aevon_db_user_settings_required_fields', 'settings IS NOT NULL AND created_at IS NOT NULL AND updated_at IS NOT NULL'),
      ('user_settings', 'aevon_db_user_settings_settings_check', 'settings IS NOT NULL AND jsonb_typeof(settings) = ''object''')
    ) AS constraints(table_name, constraint_name, definition)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conrelid = to_regclass(format('public.%I', item.table_name))
         AND conname = item.constraint_name
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%s) NOT VALID',
        item.table_name, item.constraint_name, item.definition
      );
    END IF;
  END LOOP;
END;
$checks$;

CREATE UNIQUE INDEX IF NOT EXISTS aevon_db_agent_tools_agent_key_idx
  ON public.agent_tools (agent_id, tool_key);
CREATE UNIQUE INDEX IF NOT EXISTS aevon_db_agent_run_steps_run_sequence_idx
  ON public.agent_run_steps (agent_run_id, sequence_no);
CREATE UNIQUE INDEX IF NOT EXISTS aevon_db_agent_memory_agent_key_idx
  ON public.agent_memory (agent_id, memory_key);

CREATE INDEX IF NOT EXISTS aevon_db_agents_owner_created_idx
  ON public.agents (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS aevon_db_agents_owner_status_idx
  ON public.agents (user_id, status);
CREATE INDEX IF NOT EXISTS aevon_db_agent_runs_owner_created_idx
  ON public.agent_runs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS aevon_db_agent_runs_owner_status_created_idx
  ON public.agent_runs (user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS aevon_db_agent_runs_agent_created_idx
  ON public.agent_runs (agent_id, created_at DESC)
  WHERE agent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS aevon_db_agent_tools_owner_agent_idx
  ON public.agent_tools (user_id, agent_id);
CREATE INDEX IF NOT EXISTS aevon_db_agent_run_steps_owner_created_idx
  ON public.agent_run_steps (user_id, created_at);
CREATE INDEX IF NOT EXISTS aevon_db_agent_approvals_owner_status_created_idx
  ON public.agent_approvals (user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS aevon_db_agent_approvals_run_idx
  ON public.agent_approvals (agent_run_id);
CREATE INDEX IF NOT EXISTS aevon_db_agent_approvals_approver_idx
  ON public.agent_approvals (approver_id)
  WHERE approver_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS aevon_db_agent_approvals_decided_by_idx
  ON public.agent_approvals (decided_by)
  WHERE decided_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS aevon_db_agent_approvals_approver_pending_idx
  ON public.agent_approvals (approver_id, created_at DESC)
  WHERE status = 'pending' AND approver_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS aevon_db_agent_memory_owner_agent_idx
  ON public.agent_memory (user_id, agent_id);
CREATE INDEX IF NOT EXISTS aevon_db_agent_memory_expiry_idx
  ON public.agent_memory (expires_at)
  WHERE expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS aevon_db_audit_logs_owner_created_idx
  ON public.audit_logs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS aevon_db_audit_logs_actor_idx
  ON public.audit_logs (actor_id)
  WHERE actor_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS aevon_db_audit_logs_resource_idx
  ON public.audit_logs (resource_type, resource_id, created_at DESC);

CREATE FUNCTION public.aevon_db_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$function$;

DO $triggers$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'profiles',
    'agents',
    'agent_runs',
    'agent_tools',
    'agent_run_steps',
    'agent_approvals',
    'agent_memory',
    'user_settings'
  ]
  LOOP
    EXECUTE format(
      'CREATE TRIGGER aevon_db_set_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.aevon_db_set_updated_at()',
      table_name
    );
  END LOOP;
END;
$triggers$;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_tools ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_run_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_memory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public select profiles" ON public.profiles;
DROP POLICY IF EXISTS "Allow user update own profile" ON public.profiles;

DO $core_owner_policies$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'profiles'
       AND permissive = 'PERMISSIVE'
       AND roles = ARRAY['authenticated']::name[]
       AND cmd = 'SELECT'
       AND regexp_replace(lower(coalesce(qual, '')), '[[:space:]()]', '', 'g')
           IN ('id=auth.uid', 'auth.uid=id')
       AND with_check IS NULL
  ) THEN
    CREATE POLICY aevon_db_profiles_select_self ON public.profiles
      FOR SELECT TO authenticated USING (id = auth.uid());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'profiles'
       AND permissive = 'PERMISSIVE'
       AND roles = ARRAY['authenticated']::name[]
       AND cmd = 'UPDATE'
       AND regexp_replace(lower(coalesce(qual, '')), '[[:space:]()]', '', 'g')
           IN ('id=auth.uid', 'auth.uid=id')
       AND regexp_replace(lower(coalesce(with_check, '')), '[[:space:]()]', '', 'g')
           IN ('id=auth.uid', 'auth.uid=id')
  ) THEN
    CREATE POLICY aevon_db_profiles_update_self ON public.profiles
      FOR UPDATE TO authenticated
      USING (id = auth.uid())
      WITH CHECK (id = auth.uid());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'agents'
       AND permissive = 'PERMISSIVE'
       AND roles = ARRAY['authenticated']::name[]
       AND cmd = 'SELECT'
       AND regexp_replace(lower(coalesce(qual, '')), '[[:space:]()]', '', 'g')
           IN ('user_id=auth.uid', 'auth.uid=user_id')
       AND with_check IS NULL
  ) THEN
    CREATE POLICY aevon_db_agents_select_owner ON public.agents
      FOR SELECT TO authenticated USING (user_id = auth.uid());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'agents'
       AND permissive = 'PERMISSIVE'
       AND roles = ARRAY['authenticated']::name[]
       AND cmd = 'INSERT'
       AND qual IS NULL
       AND regexp_replace(lower(coalesce(with_check, '')), '[[:space:]()]', '', 'g')
           IN ('user_id=auth.uid', 'auth.uid=user_id')
  ) THEN
    CREATE POLICY aevon_db_agents_insert_owner ON public.agents
      FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'agents'
       AND permissive = 'PERMISSIVE'
       AND roles = ARRAY['authenticated']::name[]
       AND cmd = 'UPDATE'
       AND regexp_replace(lower(coalesce(qual, '')), '[[:space:]()]', '', 'g')
           IN ('user_id=auth.uid', 'auth.uid=user_id')
       AND regexp_replace(lower(coalesce(with_check, '')), '[[:space:]()]', '', 'g')
           IN ('user_id=auth.uid', 'auth.uid=user_id')
  ) THEN
    CREATE POLICY aevon_db_agents_update_owner ON public.agents
      FOR UPDATE TO authenticated
      USING (user_id = auth.uid())
      WITH CHECK (user_id = auth.uid());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'agents'
       AND permissive = 'PERMISSIVE'
       AND roles = ARRAY['authenticated']::name[]
       AND cmd = 'DELETE'
       AND regexp_replace(lower(coalesce(qual, '')), '[[:space:]()]', '', 'g')
           IN ('user_id=auth.uid', 'auth.uid=user_id')
       AND with_check IS NULL
  ) THEN
    CREATE POLICY aevon_db_agents_delete_owner ON public.agents
      FOR DELETE TO authenticated USING (user_id = auth.uid());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'agent_runs'
       AND permissive = 'PERMISSIVE'
       AND roles = ARRAY['authenticated']::name[]
       AND cmd = 'SELECT'
       AND regexp_replace(lower(coalesce(qual, '')), '[[:space:]()]', '', 'g')
           IN ('user_id=auth.uid', 'auth.uid=user_id', 'selectauth.uidasuid=user_id')
       AND with_check IS NULL
  ) THEN
    CREATE POLICY aevon_db_agent_runs_select_owner ON public.agent_runs
      FOR SELECT TO authenticated USING (user_id = auth.uid());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'agent_runs'
       AND permissive = 'PERMISSIVE'
       AND roles = ARRAY['authenticated']::name[]
       AND cmd = 'INSERT'
       AND qual IS NULL
       AND regexp_replace(lower(coalesce(with_check, '')), '[[:space:]()]', '', 'g')
           IN ('user_id=auth.uid', 'auth.uid=user_id', 'selectauth.uidasuid=user_id')
  ) THEN
    CREATE POLICY aevon_db_agent_runs_insert_owner ON public.agent_runs
      FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'agent_runs'
       AND permissive = 'PERMISSIVE'
       AND roles = ARRAY['authenticated']::name[]
       AND cmd = 'UPDATE'
       AND regexp_replace(lower(coalesce(qual, '')), '[[:space:]()]', '', 'g')
           IN ('user_id=auth.uid', 'auth.uid=user_id', 'selectauth.uidasuid=user_id')
       AND regexp_replace(lower(coalesce(with_check, '')), '[[:space:]()]', '', 'g')
           IN ('user_id=auth.uid', 'auth.uid=user_id', 'selectauth.uidasuid=user_id')
  ) THEN
    CREATE POLICY aevon_db_agent_runs_update_owner ON public.agent_runs
      FOR UPDATE TO authenticated
      USING (user_id = auth.uid())
      WITH CHECK (user_id = auth.uid());
  END IF;
END;
$core_owner_policies$;

CREATE POLICY aevon_db_agent_tools_select_owner ON public.agent_tools
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.agents AS owned_agent
       WHERE owned_agent.id = agent_tools.agent_id
         AND owned_agent.user_id = (SELECT auth.uid())
    )
  );
CREATE POLICY aevon_db_agent_tools_insert_owner ON public.agent_tools
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.agents AS owned_agent
       WHERE owned_agent.id = agent_tools.agent_id
         AND owned_agent.user_id = (SELECT auth.uid())
    )
  );
CREATE POLICY aevon_db_agent_tools_update_owner ON public.agent_tools
  FOR UPDATE TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.agents AS owned_agent
       WHERE owned_agent.id = agent_tools.agent_id
         AND owned_agent.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.agents AS owned_agent
       WHERE owned_agent.id = agent_tools.agent_id
         AND owned_agent.user_id = (SELECT auth.uid())
    )
  );
CREATE POLICY aevon_db_agent_tools_delete_owner ON public.agent_tools
  FOR DELETE TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.agents AS owned_agent
       WHERE owned_agent.id = agent_tools.agent_id
         AND owned_agent.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY aevon_db_agent_run_steps_select_owner ON public.agent_run_steps
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.agent_runs AS owned_run
       WHERE owned_run.id = agent_run_steps.agent_run_id
         AND owned_run.user_id = (SELECT auth.uid())
    )
  );
CREATE POLICY aevon_db_agent_run_steps_insert_owner ON public.agent_run_steps
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.agent_runs AS owned_run
       WHERE owned_run.id = agent_run_steps.agent_run_id
         AND owned_run.user_id = (SELECT auth.uid())
    )
  );
CREATE POLICY aevon_db_agent_run_steps_update_owner ON public.agent_run_steps
  FOR UPDATE TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.agent_runs AS owned_run
       WHERE owned_run.id = agent_run_steps.agent_run_id
         AND owned_run.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.agent_runs AS owned_run
       WHERE owned_run.id = agent_run_steps.agent_run_id
         AND owned_run.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY aevon_db_agent_approvals_select_owner_or_approver ON public.agent_approvals
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR approver_id = (SELECT auth.uid())
  );
CREATE POLICY aevon_db_agent_approvals_insert_owner ON public.agent_approvals
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND status = 'pending'
    AND EXISTS (
      SELECT 1 FROM public.agent_runs AS owned_run
       WHERE owned_run.id = agent_approvals.agent_run_id
         AND owned_run.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY aevon_db_agent_memory_select_owner ON public.agent_memory
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.agents AS owned_agent
       WHERE owned_agent.id = agent_memory.agent_id
         AND owned_agent.user_id = (SELECT auth.uid())
    )
  );
CREATE POLICY aevon_db_agent_memory_insert_owner ON public.agent_memory
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.agents AS owned_agent
       WHERE owned_agent.id = agent_memory.agent_id
         AND owned_agent.user_id = (SELECT auth.uid())
    )
  );
CREATE POLICY aevon_db_agent_memory_update_owner ON public.agent_memory
  FOR UPDATE TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.agents AS owned_agent
       WHERE owned_agent.id = agent_memory.agent_id
         AND owned_agent.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.agents AS owned_agent
       WHERE owned_agent.id = agent_memory.agent_id
         AND owned_agent.user_id = (SELECT auth.uid())
    )
  );
CREATE POLICY aevon_db_agent_memory_delete_owner ON public.agent_memory
  FOR DELETE TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.agents AS owned_agent
       WHERE owned_agent.id = agent_memory.agent_id
         AND owned_agent.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY aevon_db_audit_logs_select_owner ON public.audit_logs
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

CREATE POLICY aevon_db_user_settings_select_self ON public.user_settings
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY aevon_db_user_settings_insert_self ON public.user_settings
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY aevon_db_user_settings_update_self ON public.user_settings
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY aevon_db_user_settings_delete_self ON public.user_settings
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

REVOKE ALL ON TABLE
  public.agents,
  public.agent_runs,
  public.agent_tools,
  public.agent_run_steps,
  public.agent_approvals,
  public.agent_memory,
  public.audit_logs,
  public.user_settings
FROM PUBLIC, anon;

REVOKE ALL PRIVILEGES ON TABLE public.profiles FROM PUBLIC, anon, authenticated;

DO $profile_column_privileges$
DECLARE
  profile_columns text;
  grantee text;
BEGIN
  SELECT string_agg(format('%I', attribute.attname), ', ' ORDER BY attribute.attnum)
    INTO profile_columns
    FROM pg_attribute AS attribute
   WHERE attribute.attrelid = 'public.profiles'::regclass
     AND attribute.attnum > 0
     AND NOT attribute.attisdropped;

  IF profile_columns IS NULL THEN
    RAISE EXCEPTION 'public.profiles has no columns; refusing to set profile privileges';
  END IF;

  FOREACH grantee IN ARRAY ARRAY['PUBLIC', 'anon', 'authenticated']
  LOOP
    EXECUTE format(
      'REVOKE SELECT (%1$s) ON TABLE public.profiles FROM %2$s',
      profile_columns, grantee
    );
    EXECUTE format(
      'REVOKE INSERT (%1$s) ON TABLE public.profiles FROM %2$s',
      profile_columns, grantee
    );
    EXECUTE format(
      'REVOKE UPDATE (%1$s) ON TABLE public.profiles FROM %2$s',
      profile_columns, grantee
    );
  END LOOP;
END;
$profile_column_privileges$;

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT (id, display_name, avatar_url) ON public.profiles TO authenticated;
GRANT UPDATE (display_name, avatar_url) ON public.profiles TO authenticated;

DO $profile_privilege_assertions$
DECLARE
  unexpected_column text;
BEGIN
  IF NOT (
    has_column_privilege('authenticated', 'public.profiles', 'id', 'SELECT')
    AND has_column_privilege('authenticated', 'public.profiles', 'display_name', 'SELECT')
    AND has_column_privilege('authenticated', 'public.profiles', 'avatar_url', 'SELECT')
    AND has_column_privilege('authenticated', 'public.profiles', 'display_name', 'UPDATE')
    AND has_column_privilege('authenticated', 'public.profiles', 'avatar_url', 'UPDATE')
  ) THEN
    RAISE EXCEPTION
      'Authenticated profile read/update grants are incomplete; refusing to continue';
  END IF;

  SELECT attribute.attname
    INTO unexpected_column
    FROM pg_attribute AS attribute
   WHERE attribute.attrelid = 'public.profiles'::regclass
     AND attribute.attnum > 0
     AND NOT attribute.attisdropped
     AND attribute.attname NOT IN ('id', 'display_name', 'avatar_url')
     AND has_column_privilege(
       'authenticated',
       'public.profiles',
       attribute.attname,
       'SELECT'
     )
   LIMIT 1;

  IF unexpected_column IS NOT NULL THEN
    RAISE EXCEPTION
      'Authenticated retains unexpected SELECT privilege on public.profiles.%',
      unexpected_column;
  END IF;

  SELECT attribute.attname
    INTO unexpected_column
    FROM pg_attribute AS attribute
   WHERE attribute.attrelid = 'public.profiles'::regclass
     AND attribute.attnum > 0
     AND NOT attribute.attisdropped
     AND attribute.attname NOT IN ('display_name', 'avatar_url')
     AND has_column_privilege(
       'authenticated',
       'public.profiles',
       attribute.attname,
       'UPDATE'
     )
   LIMIT 1;

  IF unexpected_column IS NOT NULL THEN
    RAISE EXCEPTION
      'Authenticated retains unexpected UPDATE privilege on public.profiles.%',
      unexpected_column;
  END IF;
END;
$profile_privilege_assertions$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.agents TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.agent_runs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_tools TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.agent_run_steps TO authenticated;
GRANT SELECT, INSERT ON public.agent_approvals TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agent_memory TO authenticated;
GRANT SELECT ON public.audit_logs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_settings TO authenticated;
GRANT ALL ON TABLE
  public.profiles,
  public.agents,
  public.agent_runs,
  public.agent_tools,
  public.agent_run_steps,
  public.agent_approvals,
  public.agent_memory,
  public.audit_logs,
  public.user_settings
TO service_role;

CREATE FUNCTION public.aevon_db_decide_approval(
  p_approval_id uuid,
  p_decision text,
  p_note text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor uuid := auth.uid();
  approval public.agent_approvals%ROWTYPE;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approved', 'rejected', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid approval decision' USING ERRCODE = '22023';
  END IF;
  IF p_note IS NOT NULL AND char_length(p_note) > 2000 THEN
    RAISE EXCEPTION 'Decision note is too long' USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO approval
    FROM public.agent_approvals
   WHERE id = p_approval_id
   FOR UPDATE;

  IF NOT FOUND
     OR (approval.user_id <> actor AND approval.approver_id IS DISTINCT FROM actor) THEN
    RAISE EXCEPTION 'Approval not found or access denied' USING ERRCODE = '42501';
  END IF;
  IF approval.status <> 'pending' THEN
    RAISE EXCEPTION 'Approval is no longer pending' USING ERRCODE = '22023';
  END IF;
  IF p_decision = 'cancelled' AND approval.user_id <> actor THEN
    RAISE EXCEPTION 'Only the owner can cancel an approval' USING ERRCODE = '42501';
  END IF;

  UPDATE public.agent_approvals
     SET status = p_decision,
         decision_note = p_note,
         decided_by = actor,
         decided_at = pg_catalog.now()
   WHERE id = approval.id;

  RETURN approval.id;
END;
$function$;

REVOKE ALL ON FUNCTION public.aevon_db_set_updated_at() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aevon_db_set_updated_at() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.aevon_db_decide_approval(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aevon_db_decide_approval(uuid, text, text) TO authenticated;

COMMIT;
