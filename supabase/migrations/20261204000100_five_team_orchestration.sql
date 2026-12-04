-- Five-team orchestration, stable worker lanes and automatic failure reassignment.
create table if not exists public.agent_teams (
  id uuid primary key default gen_random_uuid(),
  company_id integer not null references public.companies(id) on delete cascade,
  team_key text not null unique,
  name text not null,
  mission text not null,
  lead_agent_id integer references public.agents(id) on delete set null,
  failure_detector_agent_id integer references public.agents(id) on delete set null,
  status text not null default 'active' check (status in ('active','paused')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.agent_team_members (
  team_id uuid not null references public.agent_teams(id) on delete cascade,
  agent_id integer not null references public.agents(id) on delete cascade,
  team_role text not null default 'specialist'
    check (team_role in ('lead','failure_detector','specialist')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (team_id, agent_id)
);
create unique index if not exists agent_team_one_active_team_per_agent
  on public.agent_team_members(agent_id) where is_active;

alter table public.tasks
  add column if not exists team_id uuid references public.agent_teams(id) on delete set null,
  add column if not exists worker_slot smallint;
alter table public.tasks
  drop constraint if exists tasks_worker_slot_range;
alter table public.tasks
  add constraint tasks_worker_slot_range check (worker_slot is null or worker_slot between 0 and 59);
create index if not exists tasks_team_worker_queue_idx
  on public.tasks(team_id, worker_slot, priority, created_at)
  where status = 'queued';

create table if not exists public.agent_team_failures (
  id bigserial primary key,
  team_id uuid not null references public.agent_teams(id) on delete cascade,
  task_id integer not null references public.tasks(id) on delete cascade,
  failed_agent_id integer references public.agents(id) on delete set null,
  replacement_agent_id integer references public.agents(id) on delete set null,
  attempt_number integer not null check (attempt_number > 0),
  status text not null check (status in ('requeued','exhausted')),
  reason text not null,
  created_at timestamptz not null default now(),
  unique(task_id, attempt_number)
);
create index if not exists agent_team_failures_team_recent_idx
  on public.agent_team_failures(team_id, created_at desc);

create or replace function public.monitor_agent_team_failures(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_task record;
  v_failed_agent integer;
  v_next_agent integer;
  v_next_name text;
  v_count integer := 0;
begin
  for v_task in
    select t.id, t.team_id, t.attempts, t.error
    from public.tasks t
    where t.team_id is not null
      and t.status in ('error','failed')
      and not exists (
        select 1 from public.agent_team_failures f
        where f.task_id = t.id and f.attempt_number = greatest(1, t.attempts)
      )
    order by t.created_at
    for update skip locked
  loop
    select r.agent_id into v_failed_agent
    from public.agent_runs r
    where r.task_id = v_task.id and r.status in ('failed','error')
    order by r.started_at desc limit 1;

    if coalesce(v_task.attempts, 0) >= 3 then
      insert into public.agent_team_failures
        (team_id, task_id, failed_agent_id, attempt_number, status, reason)
      values
        (v_task.team_id, v_task.id, v_failed_agent, greatest(1, v_task.attempts),
         'exhausted', left(coalesce(v_task.error, 'Maximum retry count reached'), 1000))
      on conflict (task_id, attempt_number) do nothing;
    else
      select m.agent_id, a.name into v_next_agent, v_next_name
      from public.agent_team_members m
      join public.agents a on a.id = m.agent_id
      where m.team_id = v_task.team_id
        and m.is_active = true
        and m.agent_id is distinct from v_failed_agent
        and lower(coalesce(a.status, '')) in ('idle','active','available','error')
      order by case m.team_role when 'lead' then 0 when 'specialist' then 1 else 2 end,
        m.agent_id
      limit 1;

      if v_next_agent is not null then
        update public.tasks
        set status = 'queued',
            progress = 0,
            assigned_agent_id = v_next_agent,
            agent_name = v_next_name,
            claimed_agent_id = null,
            lease_expires_at = null,
            lease_token = null,
            started_at = null,
            completed_at = null,
            error = left('Team failure detector requeued after agent ' ||
              coalesce(v_failed_agent::text, 'unknown') || ' failed: ' ||
              coalesce(v_task.error, 'unspecified error'), 1000)
        where id = v_task.id and status in ('error','failed');

        if found then
          insert into public.agent_team_failures
            (team_id, task_id, failed_agent_id, replacement_agent_id, attempt_number, status, reason)
          values
            (v_task.team_id, v_task.id, v_failed_agent, v_next_agent,
             greatest(1, v_task.attempts), 'requeued',
             left(coalesce(v_task.error, 'Team failure detector reassigned the task'), 1000))
          on conflict (task_id, attempt_number) do nothing;
          v_count := v_count + 1;
        end if;
      end if;
    end if;
  end loop;
  return v_count;
end;
$$;

alter table public.agent_teams enable row level security;
alter table public.agent_team_members enable row level security;
alter table public.agent_team_failures enable row level security;
revoke all on public.agent_teams, public.agent_team_members, public.agent_team_failures from public, anon, authenticated;
grant select, insert, update, delete on public.agent_teams, public.agent_team_members, public.agent_team_failures to service_role;
grant usage, select on sequence public.agent_team_failures_id_seq to service_role;
revoke all on function public.monitor_agent_team_failures(timestamptz) from public, anon, authenticated;
grant execute on function public.monitor_agent_team_failures(timestamptz) to service_role;
