create schema if not exists autopolis_private;

create table if not exists autopolis_private.repository_file_cache (
  repository text not null,
  ref text not null,
  path text not null,
  sha text,
  content text not null,
  updated_at timestamptz not null default now(),
  primary key (repository, ref, path)
);

revoke all on autopolis_private.repository_file_cache from public, anon, authenticated;
grant select, insert, update, delete on autopolis_private.repository_file_cache to service_role;

create or replace function public.list_cached_repository_files(
  p_repository text,
  p_ref text default 'main',
  p_path text default '',
  p_limit integer default 200
)
returns table(path text, sha text, bytes integer)
language sql
security definer
set search_path = autopolis_private, public
as $$
  select c.path, c.sha, length(c.content)::integer as bytes
  from autopolis_private.repository_file_cache c
  where c.repository = p_repository
    and c.ref = p_ref
    and (coalesce(p_path,'') = '' or c.path = p_path or c.path like p_path || '/%')
  order by c.path
  limit greatest(1, least(coalesce(p_limit,200), 500));
$$;

create or replace function public.read_cached_repository_file(
  p_repository text,
  p_ref text,
  p_path text
)
returns table(content text, sha text, updated_at timestamptz)
language sql
security definer
set search_path = autopolis_private, public
as $$
  select c.content, c.sha, c.updated_at
  from autopolis_private.repository_file_cache c
  where c.repository = p_repository and c.ref = p_ref and c.path = p_path
  limit 1;
$$;

revoke all on function public.list_cached_repository_files(text,text,text,integer) from public, anon, authenticated;
revoke all on function public.read_cached_repository_file(text,text,text) from public, anon, authenticated;
grant execute on function public.list_cached_repository_files(text,text,text,integer) to service_role;
grant execute on function public.read_cached_repository_file(text,text,text) to service_role;
