BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.agent_runs') IS NULL
     OR to_regclass('public.audit_logs') IS NULL
     OR to_regclass('public.agent_tools') IS NULL
     OR to_regclass('public.agents') IS NULL
     OR to_regclass('public.agent_approvals') IS NULL
     OR to_regclass('public.agent_memory') IS NULL
     OR to_regprocedure(
          'public.aevon_db_save_agent(uuid,text,text,text,text,text,jsonb,text[])'
        ) IS NULL
     OR to_regprocedure('public.aevon_db_decide_approval(uuid,text,text)') IS NULL THEN
    RAISE EXCEPTION
      'Apply the AEVON control-plane migrations before enabling the tool registry';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'agent_runs'
       AND column_name = 'messages'
       AND data_type <> 'jsonb'
  ) THEN
    RAISE EXCEPTION
      'public.agent_runs.messages exists with an unexpected type';
  END IF;
END;
$preflight$;

ALTER TABLE public.agent_runs
  ADD COLUMN IF NOT EXISTS messages jsonb NOT NULL DEFAULT '[]'::jsonb;

UPDATE public.agent_runs
   SET messages = '[]'::jsonb
 WHERE messages IS NULL;

ALTER TABLE public.agent_runs
  ALTER COLUMN messages SET DEFAULT '[]'::jsonb,
  ALTER COLUMN messages SET NOT NULL;

DO $message_constraint$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_constraint AS existing_constraint
     WHERE existing_constraint.conrelid = 'public.agent_runs'::regclass
       AND existing_constraint.conname = 'aevon_db_agent_runs_messages_check'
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
           ) <> 'checkjsonb_typeof(messages)=''array'''
  ) THEN
    RAISE EXCEPTION
      'Constraint aevon_db_agent_runs_messages_check exists with an unexpected definition';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.agent_runs'::regclass
       AND conname = 'aevon_db_agent_runs_messages_check'
  ) THEN
    ALTER TABLE public.agent_runs
      ADD CONSTRAINT aevon_db_agent_runs_messages_check
      CHECK (jsonb_typeof(messages) = 'array') NOT VALID;
  END IF;
END;
$message_constraint$;

ALTER TABLE public.agent_runs
  VALIDATE CONSTRAINT aevon_db_agent_runs_messages_check;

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
  IF p_model IS NULL OR p_model NOT IN ('openai/gpt-4o-mini', 'openai/gpt-4.1-mini') THEN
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

CREATE OR REPLACE FUNCTION public.aevon_db_log_agent_run_event(
  p_run_id uuid,
  p_action text,
  p_details jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor uuid := auth.uid();
  run_owner uuid;
  audit_id uuid;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_action IS NULL OR p_action NOT IN (
    'agent.run.started',
    'agent.run.completed',
    'agent.run.failed',
    'agent.run.cancelled',
    'agent.tool.requested',
    'agent.approval.requested',
    'agent.memory.saved'
  ) THEN
    RAISE EXCEPTION 'Invalid agent audit action' USING ERRCODE = '22023';
  END IF;
  IF p_details IS NULL
     OR pg_catalog.jsonb_typeof(p_details) <> 'object'
     OR pg_catalog.octet_length(p_details::text) > 20000 THEN
    RAISE EXCEPTION 'Invalid agent audit details' USING ERRCODE = '22023';
  END IF;

  SELECT user_id
    INTO run_owner
    FROM public.agent_runs
   WHERE id = p_run_id;
  IF run_owner IS NULL OR run_owner <> actor THEN
    RAISE EXCEPTION 'Agent run not found or access denied' USING ERRCODE = '42501';
  END IF;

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
    p_action,
    'agent_run',
    p_run_id,
    p_details
  )
  RETURNING id INTO audit_id;

  RETURN audit_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.aevon_db_decide_approval(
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

  INSERT INTO public.audit_logs (
    user_id,
    actor_id,
    action,
    resource_type,
    resource_id,
    details
  )
  VALUES (
    approval.user_id,
    actor,
    'agent.approval.decision',
    'agent_approval',
    approval.id,
    pg_catalog.jsonb_build_object(
      'decision', p_decision,
      'agent_run_id', approval.agent_run_id
    )
  );

  RETURN approval.id;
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
     OR pg_catalog.octet_length(p_content::text) > 5000 THEN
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

REVOKE ALL ON FUNCTION public.aevon_db_log_agent_run_event(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aevon_db_log_agent_run_event(uuid, text, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.aevon_db_save_agent_memory(uuid, uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aevon_db_save_agent_memory(uuid, uuid, text, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.aevon_db_decide_approval(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aevon_db_decide_approval(uuid, text, text) TO authenticated;

COMMIT;
