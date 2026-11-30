-- Minimal disposable PostgreSQL fixture for the Academy fleet migration.
-- This is test-only data; never run against the production project.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;

create table public.companies (
  id integer primary key,
  building_slug text not null,
  name text not null,
  industry text not null
);

create table public.agents (
  id integer primary key,
  code text unique not null,
  name text not null,
  building_slug text not null,
  status text not null,
  current_task text,
  role text,
  department text
);

create table public.company_members (
  id serial primary key,
  company_id integer not null,
  agent_id integer,
  agent_name text not null,
  is_active boolean not null default true
);

create table public.tasks (
  id serial primary key,
  company_id integer,
  status text not null
);

create table public.agent_lifecycle_profiles (
  id bigserial primary key,
  agent_id integer unique not null,
  lifecycle_status text not null,
  company_id integer,
  assigned_building_slug text,
  assignment_duty text,
  training_track text,
  mistakes_this_cycle integer not null default 0,
  updated_at timestamptz not null default now(),
  training_level integer not null default 0,
  completed_training_cycles integer not null default 0,
  last_evaluated_at timestamptz,
  role_template_id integer,
  last_training_score numeric,
  current_score numeric not null default 0
);

create table public.agent_fleet_memberships (
  agent_id integer primary key,
  role_template_id integer,
  pool_status text not null,
  assigned_building_slug text,
  updated_at timestamptz not null default now()
);

create table public.agent_fleet_config (
  id integer primary key,
  target_capacity integer not null constraint agent_fleet_config_target_capacity_check check (target_capacity between 50 and 5000),
  reserve_floor_percent integer not null,
  max_parallel_jobs integer not null,
  updated_at timestamptz not null default now()
);

create table public.agent_lifecycle_events (
  id bigserial primary key,
  agent_id integer not null,
  profile_id bigint,
  event_type text not null,
  from_status text,
  to_status text,
  training_level integer,
  company_id integer,
  details jsonb,
  score numeric,
  mistake_count integer,
  training_cycle_id bigint
);

create table public.agent_training_cycles (
  id bigserial primary key,
  agent_id integer not null,
  profile_id bigint,
  level integer,
  track text,
  cycle_number integer,
  status text,
  score numeric,
  mistakes integer,
  submission text,
  evaluation jsonb
);

create or replace function public.start_agent_training(p_agent_id integer,p_track text)
returns jsonb language sql as $$
  select jsonb_build_object('ok',true,'agent_id',p_agent_id,'track',p_track);
$$;

-- The pre-migration trigger preserves pool membership when profiles transition.
create or replace function public.sync_agent_fleet_membership()
returns trigger language plpgsql as $$
declare
  v_pool text;
begin
  v_pool := case
    when new.lifecycle_status in ('company','city_staff') then 'active'
    when new.lifecycle_status='training' then 'training'
    when new.lifecycle_status in ('inactive','expelled') then 'inactive'
    else 'reserve'
  end;
  insert into public.agent_fleet_memberships(agent_id,role_template_id,pool_status,assigned_building_slug,updated_at)
  values(new.agent_id,new.role_template_id,v_pool,new.assigned_building_slug,now())
  on conflict(agent_id) do update set
    role_template_id=excluded.role_template_id,
    pool_status=excluded.pool_status,
    assigned_building_slug=excluded.assigned_building_slug,
    updated_at=now();
  return new;
end $$;

create trigger test_sync_agent_fleet_membership
after update on public.agent_lifecycle_profiles
for each row execute function public.sync_agent_fleet_membership();

insert into public.companies(id,building_slug,name,industry)
select i,'company-'||i,'Company '||i,'Studio'
from generate_series(1,37) i;

-- 17 current company workers + 1,999 Academy profiles (including 16 surplus reserve IDs).
insert into public.agents(id,code,name,building_slug,status,current_task,role,department)
select i,
  case when i between 2001 and 2016
    then 'ACAD-RES-2026-'||lpad((1500+i-2000)::text,4,'0')
    when i<=17 then 'COMP-WORKER-'||lpad(i::text,3,'0')
    else 'ACAD-CANDIDATE-'||lpad(i::text,4,'0') end,
  'Agent '||i,
  case when i<=17 then 'company-'||((i-1)%37+1) else 'agent-academy' end,
  'idle',
  case when i<=17 then 'Existing company task history' else 'Academy practical' end,
  'Worker','Studio'
from generate_series(1,2016) i;

insert into public.agent_lifecycle_profiles(
  agent_id,lifecycle_status,company_id,assigned_building_slug,assignment_duty,
  training_track,training_level,completed_training_cycles,role_template_id
)
select i,
  case when i<=17 then 'company' else 'academy' end,
  case when i<=17 then ((i-1)%37+1) else null end,
  case when i<=17 then 'company-'||((i-1)%37+1) else 'agent-academy' end,
  case when i<=17 then 'Existing company worker' else 'Academy candidate' end,
  case when i<=17 then null else 'academy-foundation-practical' end,
  0,0,null
from generate_series(1,2016) i;

insert into public.company_members(company_id,agent_id,agent_name,is_active)
select ((i-1)%37+1),i,'Agent '||i,true from generate_series(1,17) i;

insert into public.agent_fleet_memberships(agent_id,role_template_id,pool_status,assigned_building_slug)
select i,null,case when i<=17 then 'active' else 'reserve' end,
  case when i<=17 then 'company-'||((i-1)%37+1) else 'agent-academy' end
from generate_series(1,2016) i;

insert into public.agent_fleet_config(id,target_capacity,reserve_floor_percent,max_parallel_jobs)
values(1,2054,26,8);
