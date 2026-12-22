BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.agent_memory') IS NULL
     OR to_regclass('public.agent_approvals') IS NULL
     OR to_regclass('public.agents') IS NULL
     OR to_regclass('public.agent_runs') IS NULL
     OR to_regprocedure(
          'public.aevon_db_save_agent(uuid,text,text,text,text,text,jsonb,text[])'
        ) IS NULL THEN
    RAISE EXCEPTION
      'Apply the AEVON control-plane migrations before enabling memory approval enforcement';
  END IF;
END;
$preflight$;

ALTER TABLE public.agent_approvals
  ADD COLUMN IF NOT EXISTS consumed_at timestamptz;

DO $consumed_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.agent_approvals'::regclass
       AND conname = 'aevon_db_agent_approvals_consumed_check'
  ) THEN
    ALTER TABLE public.agent_approvals
      ADD CONSTRAINT aevon_db_agent_approvals_consumed_check
      CHECK (consumed_at IS NULL OR status = 'approved');
  END IF;
END;
$consumed_constraint$;

UPDATE public.agent_approvals AS approval
   SET consumed_at = COALESCE(approval.decided_at, approval.requested_at)
 WHERE approval.consumed_at IS NULL
   AND approval.status = 'approved'
   AND approval.context->>'tool_name' = 'save_agent_memory'
   AND EXISTS (
     SELECT 1
       FROM public.agent_memory AS memory
       JOIN public.agent_runs AS run
         ON run.id = approval.agent_run_id
        AND run.user_id = approval.user_id
      WHERE memory.user_id = approval.user_id
        AND memory.agent_id = run.agent_id
        AND memory.memory_key = btrim(approval.context #>> '{input,key}')
        AND memory.content->>'text' = btrim(approval.context #>> '{input,text}')
        AND memory.metadata->>'source_run_id' = approval.agent_run_id::text
   );

REVOKE INSERT, UPDATE ON TABLE public.agent_memory FROM PUBLIC, anon, authenticated;

DO $memory_column_privileges$
DECLARE
  memory_columns text;
BEGIN
  SELECT string_agg(format('%I', attribute.attname), ', ' ORDER BY attribute.attnum)
    INTO memory_columns
    FROM pg_attribute AS attribute
   WHERE attribute.attrelid = 'public.agent_memory'::regclass
     AND attribute.attnum > 0
     AND NOT attribute.attisdropped;

  IF memory_columns IS NULL THEN
    RAISE EXCEPTION 'public.agent_memory has no columns; refusing to set memory privileges';
  END IF;

  EXECUTE format(
    'REVOKE INSERT (%1$s), UPDATE (%1$s) ON TABLE public.agent_memory FROM PUBLIC, anon, authenticated',
    memory_columns
  );
END;
$memory_column_privileges$;

GRANT SELECT, DELETE ON TABLE public.agent_memory TO authenticated;

UPDATE public.agents
   SET model = 'gemini-3.5-flash-lite'
 WHERE model IN ('openai/gpt-4o-mini', 'openai/gpt-4.1-mini');

UPDATE public.agent_runs
   SET model = 'gemini-3.5-flash-lite'
 WHERE model IN ('openai/gpt-4o-mini', 'openai/gpt-4.1-mini');

CREATE OR REPLACE FUNCTION public.aevon_db_save_agent(
  p_agent_id uuid,
  p_name text,
  p_description text,
  p_system_prompt text,
  p_model text,
  p_status text,
  p_config jsonb,
  p_tool_keys text[]
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  actor uuid := auth.uid();
  saved_agent_id uuid;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_name IS NULL OR btrim(p_name) = '' OR char_length(btrim(p_name)) > 120 THEN
    RAISE EXCEPTION 'Invalid agent name' USING ERRCODE = '22023';
  END IF;
  IF p_description IS NOT NULL AND char_length(p_description) > 1000 THEN
    RAISE EXCEPTION 'Agent description is too long' USING ERRCODE = '22023';
  END IF;
  IF p_system_prompt IS NULL OR btrim(p_system_prompt) = '' OR char_length(p_system_prompt) > 20000 THEN
    RAISE EXCEPTION 'Invalid agent instructions' USING ERRCODE = '22023';
  END IF;
  IF p_model IS DISTINCT FROM 'gemini-3.5-flash-lite' THEN
    RAISE EXCEPTION 'Unsupported agent model' USING ERRCODE = '22023';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('draft', 'active', 'paused', 'archived') THEN
    RAISE EXCEPTION 'Invalid agent status' USING ERRCODE = '22023';
  END IF;
  IF p_config IS NULL
     OR pg_catalog.jsonb_typeof(p_config) <> 'object'
     OR p_config->>'autonomy_level' IS NULL
     OR p_config->>'autonomy_level' NOT IN ('supervised', 'balanced', 'autonomous')
     OR pg_catalog.jsonb_typeof(p_config->'require_approval') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'Invalid agent configuration' USING ERRCODE = '22023';
  END IF;
  IF p_tool_keys IS NULL
     OR pg_catalog.cardinality(p_tool_keys) > 6
     OR pg_catalog.cardinality(p_tool_keys) <> (
       SELECT pg_catalog.count(DISTINCT selected.tool_key)
         FROM pg_catalog.unnest(p_tool_keys) AS selected(tool_key)
     )
     OR EXISTS (
       SELECT 1
         FROM pg_catalog.unnest(p_tool_keys) AS selected(tool_key)
        WHERE selected.tool_key IS NULL
           OR selected.tool_key NOT IN (
             'calculator',
             'datetime',
             'data_analysis',
             'web_search',
             'http_api',
             'sql_database'
           )
     ) THEN
    RAISE EXCEPTION 'Invalid agent tool selection' USING ERRCODE = '22023';
  END IF;

  IF p_agent_id IS NULL THEN
    INSERT INTO public.agents (
      user_id,
      name,
      description,
      system_prompt,
      model,
      status,
      config
    )
    VALUES (
      actor,
      btrim(p_name),
      NULLIF(btrim(p_description), ''),
      btrim(p_system_prompt),
      p_model,
      p_status,
      p_config
    )
    RETURNING id INTO saved_agent_id;
  ELSE
    UPDATE public.agents
       SET name = btrim(p_name),
           description = NULLIF(btrim(p_description), ''),
           system_prompt = btrim(p_system_prompt),
           model = p_model,
           status = p_status,
           config = COALESCE(config, '{}'::jsonb) || p_config
     WHERE id = p_agent_id
       AND user_id = actor
    RETURNING id INTO saved_agent_id;

    IF saved_agent_id IS NULL THEN
      RAISE EXCEPTION 'Agent not found or access denied' USING ERRCODE = '42501';
    END IF;
  END IF;

  DELETE FROM public.agent_tools
   WHERE user_id = actor
     AND agent_id = saved_agent_id
     AND tool_key IN (
       'calculator',
       'datetime',
       'data_analysis',
       'web_search',
       'http_api',
       'sql_database',
       'terminal',
       'messaging'
     );

  INSERT INTO public.agent_tools (
    user_id,
    agent_id,
    tool_key,
    display_name,
    description,
    enabled
  )
  SELECT
    actor,
    saved_agent_id,
    selected.tool_key,
    CASE selected.tool_key
      WHEN 'calculator' THEN 'Calculator'
      WHEN 'datetime' THEN 'Date and time'
      WHEN 'data_analysis' THEN 'Structured data analysis'
      WHEN 'web_search' THEN 'Web Search'
      WHEN 'http_api' THEN 'Approved HTTP API'
      WHEN 'sql_database' THEN 'Workspace data'
    END,
    CASE selected.tool_key
      WHEN 'calculator' THEN 'Perform finite basic arithmetic.'
      WHEN 'datetime' THEN 'Get current time, parse dates, and add durations.'
      WHEN 'data_analysis' THEN 'Summarize bounded structured data.'
      WHEN 'web_search' THEN 'Search the public web with the configured provider.'
      WHEN 'http_api' THEN 'Call a server-configured API after owner approval.'
      WHEN 'sql_database' THEN 'Read owner-scoped run history and memory, and save approved memory.'
    END,
    true
  FROM pg_catalog.unnest(p_tool_keys) AS selected(tool_key);

  RETURN saved_agent_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.aevon_db_save_agent_memory(
  p_agent_id uuid,
  p_run_id uuid,
  p_memory_key text,
  p_content jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor uuid := auth.uid();
  memory_id uuid;
  approved_request_id uuid;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_memory_key IS NULL
     OR btrim(p_memory_key) = ''
     OR char_length(btrim(p_memory_key)) > 200 THEN
    RAISE EXCEPTION 'Invalid agent memory key' USING ERRCODE = '22023';
  END IF;
  IF p_content IS NULL
     OR pg_catalog.jsonb_typeof(p_content) <> 'object'
     OR pg_catalog.jsonb_typeof(p_content->'text') IS DISTINCT FROM 'string'
     OR char_length(btrim(p_content->>'text')) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Invalid agent memory content' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM public.agents
     WHERE id = p_agent_id
       AND user_id = actor
  ) THEN
    RAISE EXCEPTION 'Agent not found or access denied' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM public.agent_runs
     WHERE id = p_run_id
       AND agent_id = p_agent_id
       AND user_id = actor
       AND status = 'running'
  ) THEN
    RAISE EXCEPTION 'Agent run not found or not active' USING ERRCODE = '42501';
  END IF;

  SELECT approval.id
    INTO approved_request_id
    FROM public.agent_approvals AS approval
   WHERE approval.user_id = actor
     AND approval.agent_run_id = p_run_id
     AND approval.status = 'approved'
     AND approval.decided_by IS NOT NULL
     AND approval.consumed_at IS NULL
     AND approval.context->>'tool_name' = 'save_agent_memory'
     AND btrim(approval.context #>> '{input,key}') = btrim(p_memory_key)
     AND btrim(approval.context #>> '{input,text}') = btrim(p_content->>'text')
   ORDER BY approval.requested_at DESC, approval.id
   LIMIT 1
   FOR UPDATE;

  IF approved_request_id IS NULL THEN
    RAISE EXCEPTION 'An approved matching memory request is required' USING ERRCODE = '42501';
  END IF;

  UPDATE public.agent_approvals
     SET consumed_at = pg_catalog.now()
   WHERE id = approved_request_id
     AND consumed_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The memory approval has already been used' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.agent_memory (
    user_id,
    agent_id,
    memory_key,
    memory_type,
    content,
    metadata
  )
  VALUES (
    actor,
    p_agent_id,
    btrim(p_memory_key),
    'note',
    p_content,
    pg_catalog.jsonb_build_object('source_run_id', p_run_id)
  )
  ON CONFLICT (agent_id, memory_key)
  DO UPDATE SET
    memory_type = EXCLUDED.memory_type,
    content = EXCLUDED.content,
    metadata = EXCLUDED.metadata,
    updated_at = pg_catalog.now()
  RETURNING id INTO memory_id;

  INSERT INTO public.audit_logs (
    user_id,
    actor_id,
    action,
    resource_type,
    resource_id,
    details
  )
  VALUES (
    actor,
    actor,
    'agent.memory.saved',
    'agent_run',
    p_run_id,
    pg_catalog.jsonb_build_object(
      'memory_id', memory_id,
      'memory_key', btrim(p_memory_key)
    )
  );

  RETURN memory_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.aevon_db_save_agent_memory(uuid, uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aevon_db_save_agent_memory(uuid, uuid, text, jsonb) TO authenticated;

COMMIT;
