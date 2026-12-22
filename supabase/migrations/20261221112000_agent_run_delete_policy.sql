BEGIN;

DO $policy$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'agent_runs'
       AND policyname = 'aevon_db_agent_runs_delete_owner'
       AND NOT (
         permissive = 'PERMISSIVE'
         AND cmd = 'DELETE'
         AND roles = ARRAY['authenticated'::name]
         AND regexp_replace(lower(coalesce(qual, '')), '[[:space:]()]', '', 'g')
             IN ('user_id=auth.uid', 'auth.uid=user_id', 'selectauth.uidasuid=user_id')
         AND with_check IS NULL
       )
  ) THEN
    RAISE EXCEPTION
      'Policy aevon_db_agent_runs_delete_owner exists with an unexpected definition';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'agent_runs'
       AND policyname = 'aevon_db_agent_runs_delete_owner'
  ) THEN
    CREATE POLICY aevon_db_agent_runs_delete_owner ON public.agent_runs
      FOR DELETE TO authenticated USING (user_id = auth.uid());
  END IF;
END;
$policy$;

GRANT DELETE ON public.agent_runs TO authenticated;

COMMIT;
