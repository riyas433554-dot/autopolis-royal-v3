-- Reusable agent role templates and a single fleet roster.
-- Existing agents are preserved; this migration does not create duplicate agents,
-- change lifecycle status, or apply itself to production.

create table if not exists public.agent_role_templates (
  id bigserial primary key,
  template_key text not null unique,
  source_repo text,
  source_agent_key text,
  source_path text,
  source_blob_sha text,
  source_description text,
  source_tools text,
  source_model text,
  role_name text not null,
  department text,
  default_building_slug text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint agent_role_templates_source_pair check (
    (source_repo is null and source_agent_key is null)
    or (source_repo is not null and source_agent_key is not null)
  )
);

alter table public.agent_lifecycle_profiles
  add column if not exists role_template_id bigint
    references public.agent_role_templates(id) on delete set null;

create index if not exists agent_lifecycle_role_template_idx
  on public.agent_lifecycle_profiles(role_template_id)
  where role_template_id is not null;

-- Seed one template per pinned ECC role, and one reusable local template per
-- department+role. Existing agent instances remain distinct.
insert into public.agent_role_templates (
  template_key, source_repo, source_agent_key, source_path, source_blob_sha,
  source_description, source_tools, source_model, role_name, department,
  default_building_slug
)
select distinct on (template_key)
  template_key, source_repo, source_agent_key, source_path, source_blob_sha,
  source_description, source_tools, source_model, role_name, department,
  default_building_slug
from (
  select
    case when p.source_repo is not null and p.source_agent_key is not null
      then 'ecc:' || p.source_repo || ':' || p.source_agent_key
      else 'local:' || coalesce(nullif(lower(trim(a.department)), ''), 'general')
        || ':' || coalesce(nullif(lower(trim(a.role)), ''), 'agent')
    end as template_key,
    p.source_repo, p.source_agent_key, p.source_path, p.source_blob_sha,
    p.source_description, p.source_tools, p.source_model,
    coalesce(nullif(trim(a.role), ''), 'General agent') as role_name,
    a.department, coalesce(p.assigned_building_slug, a.building_slug) as default_building_slug
  from public.agents a
  left join public.agent_lifecycle_profiles p on p.agent_id = a.id
) source_rows
order by template_key, source_blob_sha nulls last, role_name
on conflict (template_key) do update set
  source_repo = excluded.source_repo,
  source_agent_key = excluded.source_agent_key,
  source_path = excluded.source_path,
  source_blob_sha = excluded.source_blob_sha,
  source_description = excluded.source_description,
  source_tools = excluded.source_tools,
  source_model = excluded.source_model,
  role_name = excluded.role_name,
  department = excluded.department,
  default_building_slug = coalesce(agent_role_templates.default_building_slug, excluded.default_building_slug),
  updated_at = now();

update public.agent_lifecycle_profiles p
set role_template_id = t.id,
    updated_at = now()
from public.agents a
join public.agent_role_templates t on t.template_key =
  case when a.id is not null and exists (
    select 1 from public.agent_lifecycle_profiles ecc
    where ecc.agent_id = a.id and ecc.source_repo is not null and ecc.source_agent_key is not null
  ) then (
    select 'ecc:' || ecc.source_repo || ':' || ecc.source_agent_key
    from public.agent_lifecycle_profiles ecc where ecc.agent_id = a.id
  ) else 'local:' || coalesce(nullif(lower(trim(a.department)), ''), 'general')
    || ':' || coalesce(nullif(lower(trim(a.role)), ''), 'agent')
  end
where p.agent_id = a.id and p.role_template_id is null;

create table if not exists public.agent_fleet_memberships (
  agent_id integer primary key references public.agents(id) on delete cascade,
  role_template_id bigint references public.agent_role_templates(id) on delete set null,
  pool_status text not null default 'bench'
    check (pool_status in ('active', 'reserve', 'training', 'bench', 'inactive')),
  assigned_building_slug text,
  last_claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists agent_fleet_pool_idx
  on public.agent_fleet_memberships(pool_status, role_template_id);
create index if not exists agent_fleet_building_idx
  on public.agent_fleet_memberships(assigned_building_slug, pool_status);

insert into public.agent_fleet_memberships (
  agent_id, role_template_id, pool_status, assigned_building_slug
)
select a.id, p.role_template_id,
  case
    when p.lifecycle_status in ('city_staff', 'company') then 'active'
    when p.lifecycle_status = 'training' then 'training'
    when p.lifecycle_status = 'graduated' then 'reserve'
    when p.lifecycle_status in ('academy', 'interview') then 'bench'
    when p.lifecycle_status in ('expelled', 'inactive') then 'inactive'
    else 'bench'
  end,
  coalesce(p.assigned_building_slug, a.building_slug)
from public.agents a
left join public.agent_lifecycle_profiles p on p.agent_id = a.id
on conflict (agent_id) do update set
  role_template_id = coalesce(agent_fleet_memberships.role_template_id, excluded.role_template_id),
  assigned_building_slug = coalesce(agent_fleet_memberships.assigned_building_slug, excluded.assigned_building_slug),
  updated_at = now();

-- Capacity is a planning ceiling, not a claim that all agents are trained or
-- that the provider/account quota supports this concurrency.
create table if not exists public.agent_fleet_config (
  id smallint primary key default 1 check (id = 1),
  target_capacity integer not null default 100 check (target_capacity between 50 and 1000),
  reserve_floor_percent integer not null default 15 check (reserve_floor_percent between 5 and 40),
  max_parallel_jobs integer not null default 8 check (max_parallel_jobs between 1 and 100),
  updated_at timestamptz not null default now()
);

insert into public.agent_fleet_config(id, target_capacity, reserve_floor_percent, max_parallel_jobs)
values (1, 100, 15, 8)
on conflict (id) do nothing;

alter table public.agent_role_templates enable row level security;
alter table public.agent_fleet_memberships enable row level security;
alter table public.agent_fleet_config enable row level security;

revoke all on public.agent_role_templates from anon, authenticated;
revoke all on public.agent_fleet_memberships from anon, authenticated;
revoke all on public.agent_fleet_config from anon, authenticated;
grant all on public.agent_role_templates to service_role;
grant all on public.agent_fleet_memberships to service_role;
grant all on public.agent_fleet_config to service_role;
grant usage, select on sequence public.agent_role_templates_id_seq to service_role;


-- Atomically swap a failed active agent for a trained reserve in the same
-- building. Reserve selection is row-locked to prevent two runners promoting
-- the same replacement. No replacement is reported if the pool is empty.
create or replace function public.promote_agent_reserve(
  p_building_slug text,
  p_replacing_agent_id integer default null,
  p_company_id integer default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_replacement_id integer;
  v_old_agent_id integer;
begin
  if p_building_slug is null or length(trim(p_building_slug)) = 0 then
    raise exception 'building_slug is required';
  end if;

  select fm.agent_id into v_replacement_id
  from public.agent_fleet_memberships fm
  join public.agent_lifecycle_profiles rp on rp.agent_id = fm.agent_id
  left join public.agent_lifecycle_profiles oldp on oldp.agent_id = p_replacing_agent_id
  where fm.assigned_building_slug = p_building_slug
    and fm.pool_status = 'reserve'
    and ((p_company_id is not null and rp.lifecycle_status = 'company' and rp.company_id = p_company_id)
      or (p_company_id is null and rp.lifecycle_status = 'city_staff'))
  order by (fm.role_template_id = oldp.role_template_id) desc nulls last, fm.agent_id
  limit 1
  for update of fm skip locked;

  if v_replacement_id is null then
    return jsonb_build_object('ok', false, 'reason', 'no_trained_reserve', 'building_slug', p_building_slug);
  end if;

  if p_replacing_agent_id is not null then
    update public.agent_fleet_memberships
      set pool_status = 'bench', updated_at = now()
      where agent_id = p_replacing_agent_id
        and assigned_building_slug = p_building_slug
        and pool_status = 'active'
      returning agent_id into v_old_agent_id;

    if v_old_agent_id is null then
      return jsonb_build_object('ok', false, 'reason', 'replaced_agent_not_active', 'building_slug', p_building_slug);
    end if;
  end if;

  update public.agent_fleet_memberships
    set pool_status = 'active', updated_at = now()
    where agent_id = v_replacement_id and pool_status = 'reserve';

  update public.agents
    set status = 'idle', current_task = null
    where id = v_replacement_id;

  if v_old_agent_id is not null then
    update public.agents
      set status = 'error', current_task = 'Moved to bench after automatic reserve replacement'
      where id = v_old_agent_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'building_slug', p_building_slug,
    'replacement_agent_id', v_replacement_id,
    'replaced_agent_id', v_old_agent_id
  );
end;
$$;

revoke all on function public.promote_agent_reserve(text, integer, integer) from public, anon, authenticated;
grant execute on function public.promote_agent_reserve(text, integer, integer) to service_role;


-- Keep the roster synchronized with lifecycle transitions. Active capacity and
-- reserve floor apply to the whole fleet (not 100 agents per building).
create or replace function public.sync_agent_fleet_membership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_building text;
  v_agent_building text;
  v_pool_status text := 'bench';
  v_target integer := 100;
  v_reserve_percent integer := 15;
  v_active_count integer := 0;
  v_active_limit integer := 85;
  v_existing_status text;
begin
  select building_slug into v_agent_building from public.agents where id = new.agent_id;
  v_building := coalesce(new.assigned_building_slug, v_agent_building);

  select target_capacity, reserve_floor_percent
    into v_target, v_reserve_percent
    from public.agent_fleet_config where id = 1
    for update;
  v_active_limit := greatest(1, v_target - ceil(v_target * v_reserve_percent / 100.0)::integer);

  if new.lifecycle_status = 'training' then
    v_pool_status := 'training';
  elsif new.lifecycle_status in ('city_staff', 'company') then
    select pool_status into v_existing_status from public.agent_fleet_memberships
      where agent_id = new.agent_id;
    if v_existing_status = 'active' then
      v_pool_status := 'active';
    else
      select count(*) into v_active_count from public.agent_fleet_memberships where pool_status = 'active';
      v_pool_status := case when v_active_count < v_active_limit then 'active' else 'reserve' end;
    end if;
  elsif new.lifecycle_status in ('expelled', 'inactive') then
    v_pool_status := 'inactive';
  end if;

  insert into public.agent_fleet_memberships(
    agent_id, role_template_id, pool_status, assigned_building_slug, updated_at
  ) values (
    new.agent_id, new.role_template_id, v_pool_status, v_building, now()
  )
  on conflict (agent_id) do update set
    role_template_id = coalesce(excluded.role_template_id, agent_fleet_memberships.role_template_id),
    assigned_building_slug = coalesce(excluded.assigned_building_slug, agent_fleet_memberships.assigned_building_slug),
    pool_status = case
      when agent_fleet_memberships.pool_status = 'active' and excluded.pool_status = 'active' then 'active'
      else excluded.pool_status
    end,
    updated_at = now();

  return new;
end;
$$;

drop trigger if exists agent_lifecycle_fleet_sync on public.agent_lifecycle_profiles;
create trigger agent_lifecycle_fleet_sync
after insert or update of lifecycle_status, role_template_id, assigned_building_slug
on public.agent_lifecycle_profiles
for each row execute function public.sync_agent_fleet_membership();

revoke all on function public.sync_agent_fleet_membership() from public, anon, authenticated;
