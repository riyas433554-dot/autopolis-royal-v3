\set ON_ERROR_STOP on

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE ROLE supabase_admin NOLOGIN;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role, supabase_admin;
GRANT CREATE ON SCHEMA public TO supabase_admin;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON TABLES TO anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON TABLES TO anon, authenticated, service_role;

CREATE TABLE public.stage1_existing_acl_table (id bigint PRIMARY KEY);
CREATE TABLE public.stage1_postgres_before (id bigint PRIMARY KEY);

SET ROLE supabase_admin;
CREATE TABLE public.stage1_supabase_admin_before (id bigint PRIMARY KEY);
RESET ROLE;
