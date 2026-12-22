-- Read-only inventory for the Aevon tables before applying migrations.
-- Run in Supabase SQL Editor. This script does not read row contents.
-- estimated_rows is a catalog estimate; NULL means unknown, not necessarily empty.

WITH target_tables(table_name) AS (
  VALUES
    ('profiles'),
    ('agents'),
    ('agent_runs'),
    ('agent_tools'),
    ('agent_run_steps'),
    ('agent_approvals'),
    ('agent_memory'),
    ('audit_logs'),
    ('user_settings')
)
SELECT
  targets.table_name,
  CASE WHEN cls.oid IS NULL THEN 'missing' ELSE 'present' END AS state,
  cls.relkind,
  cls.relrowsecurity AS rls_enabled,
  cls.relforcerowsecurity AS rls_forced,
  CASE
    WHEN cls.oid IS NULL OR cls.reltuples < 0 THEN NULL
    ELSE cls.reltuples::bigint
  END AS estimated_rows
FROM target_tables AS targets
LEFT JOIN pg_namespace AS ns
  ON ns.nspname = 'public'
LEFT JOIN pg_class AS cls
  ON cls.relnamespace = ns.oid
 AND cls.relname = targets.table_name
ORDER BY targets.table_name;

SELECT
  columns.table_name,
  columns.ordinal_position,
  columns.column_name,
  columns.data_type,
  columns.udt_name,
  columns.is_nullable,
  columns.column_default
FROM information_schema.columns AS columns
WHERE columns.table_schema = 'public'
  AND columns.table_name IN (
    'profiles',
    'agents',
    'agent_runs',
    'agent_tools',
    'agent_run_steps',
    'agent_approvals',
    'agent_memory',
    'audit_logs',
    'user_settings'
  )
ORDER BY columns.table_name, columns.ordinal_position;

SELECT
  table_relation.relname AS table_name,
  constraints.conname AS constraint_name,
  CASE constraints.contype
    WHEN 'p' THEN 'PRIMARY KEY'
    WHEN 'f' THEN 'FOREIGN KEY'
    WHEN 'u' THEN 'UNIQUE'
    WHEN 'c' THEN 'CHECK'
    WHEN 'x' THEN 'EXCLUSION'
    ELSE constraints.contype::text
  END AS constraint_type,
  pg_get_constraintdef(constraints.oid, true) AS definition
FROM pg_constraint AS constraints
JOIN pg_class AS table_relation
  ON table_relation.oid = constraints.conrelid
JOIN pg_namespace AS table_schema
  ON table_schema.oid = table_relation.relnamespace
WHERE table_schema.nspname = 'public'
  AND table_relation.relname IN (
    'profiles',
    'agents',
    'agent_runs',
    'agent_tools',
    'agent_run_steps',
    'agent_approvals',
    'agent_memory',
    'audit_logs',
    'user_settings'
  )
ORDER BY table_name, constraint_type, constraint_name;

SELECT
  tablename AS table_name,
  policyname,
  permissive,
  roles,
  cmd,
  qual AS using_expression,
  with_check AS check_expression
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles',
    'agents',
    'agent_runs',
    'agent_tools',
    'agent_run_steps',
    'agent_approvals',
    'agent_memory',
    'audit_logs',
    'user_settings'
  )
ORDER BY tablename, policyname;

SELECT
  table_relation.relname AS table_name,
  trig.tgname AS trigger_name,
  pg_get_triggerdef(trig.oid, true) AS definition
FROM pg_trigger AS trig
JOIN pg_class AS table_relation
  ON table_relation.oid = trig.tgrelid
JOIN pg_namespace AS table_schema
  ON table_schema.oid = table_relation.relnamespace
WHERE table_schema.nspname = 'public'
  AND NOT trig.tgisinternal
  AND table_relation.relname IN (
    'profiles',
    'agents',
    'agent_runs',
    'agent_tools',
    'agent_run_steps',
    'agent_approvals',
    'agent_memory',
    'audit_logs',
    'user_settings'
  )
ORDER BY table_name, trigger_name;

SELECT
  tablename AS table_name,
  indexname,
  indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles',
    'agents',
    'agent_runs',
    'agent_tools',
    'agent_run_steps',
    'agent_approvals',
    'agent_memory',
    'audit_logs',
    'user_settings'
  )
ORDER BY tablename, indexname;
