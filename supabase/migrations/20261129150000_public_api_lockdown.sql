-- Lock down the exposed public schema for browser/API client roles.
-- Autopolis application routes use the server-side service_role client
-- (api/db-client.js); the browser Supabase client is used for Auth only.
-- service_role bypasses RLS and remains server-only.
--
-- Intentionally no anon/authenticated data policies are granted here.
-- Any future direct client access must be designed per-table and reviewed.

begin;

do $$
declare
  target record;
  deny_policy constant text := 'deny_public_client_access';
begin
  for target in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind in ('r', 'p')
  loop
    execute format(
      'alter table %I.%I enable row level security',
      'public',
      target.relname
    );

    if not exists (
      select 1
      from pg_policies p
      where p.schemaname = 'public'
        and p.tablename = target.relname
        and p.policyname = deny_policy
    ) then
      execute format(
        'create policy %I on %I.%I as restrictive for all to anon, authenticated using (false) with check (false)',
        deny_policy,
        'public',
        target.relname
      );
    end if;
  end loop;
end
$$;

-- RLS does not remove SQL privileges. Remove all direct client privileges
-- on tables/views, sequences, and callable public-schema functions.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

-- Preserve server-side API behavior. The key is already server-only and the
-- service_role role has BYPASSRLS by design.
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Prevent new objects from silently reopening client access. PostgreSQL's
-- built-in global function EXECUTE default is revoked; schema-specific grants
-- are then narrowed for each object creator.
alter default privileges revoke execute on functions from public;

alter default privileges in schema public
  revoke all on tables from anon, authenticated;
alter default privileges in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges in schema public
  revoke execute on functions from public, anon, authenticated;

alter default privileges in schema public
  grant all on tables to service_role;
alter default privileges in schema public
  grant all on sequences to service_role;
alter default privileges in schema public
  grant execute on functions to service_role;

-- Supabase also creates some objects as supabase_admin. Secure that role's
-- public-schema defaults independently; default privileges belong to creator.
alter default privileges for role supabase_admin revoke execute on functions from public;
alter default privileges for role supabase_admin in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role supabase_admin in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges for role supabase_admin in schema public
  revoke execute on functions from public, anon, authenticated;
alter default privileges for role supabase_admin in schema public
  grant all on tables to service_role;
alter default privileges for role supabase_admin in schema public
  grant all on sequences to service_role;
alter default privileges for role supabase_admin in schema public
  grant execute on functions to service_role;

commit;
