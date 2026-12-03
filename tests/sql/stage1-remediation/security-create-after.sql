\set ON_ERROR_STOP on

CREATE TABLE public.stage1_postgres_after (id bigint PRIMARY KEY);

SET ROLE supabase_admin;
CREATE TABLE public.stage1_supabase_admin_after (id bigint PRIMARY KEY);
RESET ROLE;
