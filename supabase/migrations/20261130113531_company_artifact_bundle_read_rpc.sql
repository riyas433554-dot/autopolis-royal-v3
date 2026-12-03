-- Read the private project source files for a company task's isolated media worker bundle.
-- API code verifies the company/task context before invoking this service-role-only RPC.
create or replace function public.get_company_artifact_files_for_task(p_task_id integer)
returns table(path text, content text, mime_type text, size_bytes integer)
language sql
security definer
set search_path = pg_catalog, autopolis_private
as $$
  select f.path, f.content, f.mime_type, octet_length(f.content)::integer
  from autopolis_private.company_deliverable_files f
  where f.task_id = p_task_id
  order by f.path;
$$;

revoke all on function public.get_company_artifact_files_for_task(integer) from public, anon, authenticated;
grant execute on function public.get_company_artifact_files_for_task(integer) to service_role;