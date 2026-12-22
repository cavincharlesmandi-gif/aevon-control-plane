-- Atomic, owner-scoped agent and managed-tool persistence for the Agents UI.
-- Apply after 20261212155000_aevon_agent_control_plane.sql.

BEGIN;

CREATE FUNCTION public.aevon_db_save_agent(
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
     OR pg_catalog.cardinality(p_tool_keys) > 5
     OR pg_catalog.cardinality(p_tool_keys) <> (
       SELECT pg_catalog.count(DISTINCT selected.tool_key)
         FROM pg_catalog.unnest(p_tool_keys) AS selected(tool_key)
     )
     OR EXISTS (
       SELECT 1
         FROM pg_catalog.unnest(p_tool_keys) AS selected(tool_key)
        WHERE selected.tool_key IS NULL
           OR selected.tool_key NOT IN ('calculator', 'web_search', 'sql_database', 'terminal', 'messaging')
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
     AND tool_key IN ('calculator', 'web_search', 'sql_database', 'terminal', 'messaging');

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
      WHEN 'web_search' THEN 'Web Search'
      WHEN 'sql_database' THEN 'SQL Database'
      WHEN 'terminal' THEN 'Terminal'
      WHEN 'messaging' THEN 'Messaging'
    END,
    CASE selected.tool_key
      WHEN 'calculator' THEN 'Perform basic addition, subtraction, multiplication, and division.'
      WHEN 'web_search' THEN 'Search the public web for current information.'
      WHEN 'sql_database' THEN 'Query connected workspace databases.'
      WHEN 'terminal' THEN 'Run commands in an approved execution environment.'
      WHEN 'messaging' THEN 'Send messages through connected workspace channels.'
    END,
    true
  FROM pg_catalog.unnest(p_tool_keys) AS selected(tool_key);

  RETURN saved_agent_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.aevon_db_save_agent(uuid, text, text, text, text, text, jsonb, text[])
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aevon_db_save_agent(uuid, text, text, text, text, text, jsonb, text[])
  TO authenticated;

COMMIT;
