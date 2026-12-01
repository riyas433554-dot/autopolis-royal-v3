#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point to the disposable PostgreSQL test database}"
migration="supabase/migrations/20261129150000_public_api_lockdown.sql"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
  CREATE ROLE anon NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  CREATE ROLE authenticated NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
EXCEPTION WHEN duplicate_object THEN ALTER ROLE service_role BYPASSRLS;
END $$;

-- Reproduce Supabase's public-schema table/sequence defaults and global
-- PUBLIC function EXECUTE default, plus the second object-creator role.
CREATE ROLE supabase_admin NOLOGIN;
GRANT CREATE ON SCHEMA public TO supabase_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin GRANT EXECUTE ON FUNCTIONS TO PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO PUBLIC, anon, authenticated, service_role;

CREATE TABLE public.tasks (id integer PRIMARY KEY);
CREATE SEQUENCE public.tasks_id_seq;
CREATE FUNCTION public.test_rpc() RETURNS integer LANGUAGE sql AS $$ SELECT 7 $$;
INSERT INTO public.tasks VALUES (1);
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO PUBLIC, anon, authenticated;
SQL

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$migration"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.tasks'::regclass) THEN
    RAISE EXCEPTION 'RLS was not enabled on public.tasks';
  END IF;
  IF has_table_privilege('anon', 'public.tasks', 'SELECT')
     OR has_table_privilege('authenticated', 'public.tasks', 'INSERT') THEN
    RAISE EXCEPTION 'client table grants were not revoked';
  END IF;
  IF has_sequence_privilege('anon', 'public.tasks_id_seq', 'USAGE')
     OR has_sequence_privilege('authenticated', 'public.tasks_id_seq', 'UPDATE') THEN
    RAISE EXCEPTION 'client sequence grants were not revoked';
  END IF;
  IF has_function_privilege('anon', 'public.test_rpc()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.test_rpc()', 'EXECUTE') THEN
    RAISE EXCEPTION 'client function execution was not revoked';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.tasks', 'SELECT')
     OR NOT has_sequence_privilege('service_role', 'public.tasks_id_seq', 'USAGE')
     OR NOT has_function_privilege('service_role', 'public.test_rpc()', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role lost backend privileges';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tasks'
      AND policyname = 'deny_public_client_access'
      AND permissive = 'RESTRICTIVE'
  ) THEN
    RAISE EXCEPTION 'restrictive deny policy was not created';
  END IF;
END
$$;

-- Verify default-privilege guards for both supported object creators.
CREATE TABLE public.future_table (id serial PRIMARY KEY);
CREATE FUNCTION public.future_rpc() RETURNS integer LANGUAGE sql AS $$ SELECT 9 $$;
SET ROLE supabase_admin;
CREATE TABLE public.future_admin_table (id serial PRIMARY KEY);
CREATE FUNCTION public.future_admin_rpc() RETURNS integer LANGUAGE sql AS $$ SELECT 11 $$;
RESET ROLE;

DO $$
BEGIN
  IF has_table_privilege('anon', 'public.future_table', 'SELECT')
     OR has_table_privilege('authenticated', 'public.future_table', 'INSERT') THEN
    RAISE EXCEPTION 'future table received client grants';
  END IF;
  IF has_sequence_privilege('anon', 'public.future_table_id_seq', 'USAGE') THEN
    RAISE EXCEPTION 'future sequence received client grants';
  END IF;
  IF has_function_privilege('anon', 'public.future_rpc()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.future_rpc()', 'EXECUTE') THEN
    RAISE EXCEPTION 'future function received client execution';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.future_table', 'SELECT')
     OR NOT has_sequence_privilege('service_role', 'public.future_table_id_seq', 'USAGE')
     OR NOT has_function_privilege('service_role', 'public.future_rpc()', 'EXECUTE') THEN
    RAISE EXCEPTION 'postgres service_role default privileges were not preserved';
  END IF;
  IF has_table_privilege('anon', 'public.future_admin_table', 'SELECT')
     OR has_sequence_privilege('anon', 'public.future_admin_table_id_seq', 'USAGE')
     OR has_function_privilege('anon', 'public.future_admin_rpc()', 'EXECUTE') THEN
    RAISE EXCEPTION 'supabase_admin future grants: table anon=% auth=%; sequence anon=% auth=%; function anon=% auth=%',
      has_table_privilege('anon', 'public.future_admin_table', 'SELECT'),
      has_table_privilege('authenticated', 'public.future_admin_table', 'SELECT'),
      has_sequence_privilege('anon', 'public.future_admin_table_id_seq', 'USAGE'),
      has_sequence_privilege('authenticated', 'public.future_admin_table_id_seq', 'USAGE'),
      has_function_privilege('anon', 'public.future_admin_rpc()', 'EXECUTE'),
      has_function_privilege('authenticated', 'public.future_admin_rpc()', 'EXECUTE');
  END IF;
  IF NOT has_table_privilege('service_role', 'public.future_admin_table', 'SELECT')
     OR NOT has_sequence_privilege('service_role', 'public.future_admin_table_id_seq', 'USAGE')
     OR NOT has_function_privilege('service_role', 'public.future_admin_rpc()', 'EXECUTE') THEN
    RAISE EXCEPTION 'supabase_admin service_role default privileges were not preserved';
  END IF;
END
$$;

SET ROLE service_role;
SELECT count(*) AS service_role_can_read_tasks FROM public.tasks;
RESET ROLE;

SELECT 'public schema lockdown SQL checks passed' AS result;
SQL
