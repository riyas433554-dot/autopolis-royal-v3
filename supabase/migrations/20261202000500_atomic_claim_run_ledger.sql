-- Make task + agent + run ledger a single atomic claim transaction.
-- The unique run_key makes a duplicate claim attempt fail closed.
alter table public.agent_runs add column if not exists run_key uuid;
create unique index if not exists agent_runs_run_key_unique
  on public.agent_runs(run_key) where run_key is not null;

drop function if exists public.claim_agent_task(integer,integer,text,timestamptz);
drop function if exists public.claim_agent_task(integer,integer,text,text,timestamptz);

create or replace function public.claim_agent_task(
  p_task_id integer,
  p_agent_id integer,
  p_agent_name text,
  p_lease_token text,
  p_now timestamptz,
  p_lifecycle_profile_id bigint,
  p_provider text,
  p_model text,
  p_input_text text,
  p_run_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_task public.tasks%rowtype;
  v_agent public.agents%rowtype;
  v_marker text;
  v_run_id bigint;
begin
  if p_now is null
     or p_run_key is null
     or coalesce(length(trim(p_lease_token)), 0) = 0
     or coalesce(length(trim(p_provider)), 0) = 0
     or coalesce(length(trim(p_model)), 0) = 0
     or coalesce(length(trim(p_input_text)), 0) = 0 then
    return jsonb_build_object('claimed',false,'reason','invalid_run_metadata');
  end if;

  -- Lock task first: concurrent agents cannot both pass the queued check.
  select * into v_task
    from public.tasks
    where id=p_task_id and status='queued'
    for update;
  if not found then
    return jsonb_build_object('claimed',false,'reason','task_not_queued');
  end if;

  v_marker := 'Running task #'||p_task_id||' · lease '||left(p_lease_token,8)||': '||coalesce(v_task.title,'Untitled task');

  update public.agents
    set status='busy', current_task=v_marker
    where id=p_agent_id and lower(coalesce(status,'')) in ('idle','active','available','error')
    returning * into v_agent;
  if not found then
    return jsonb_build_object('claimed',false,'reason','agent_busy');
  end if;

  update public.tasks
    set status='running', progress=10, started_at=p_now, completed_at=null,
        error=null, attempts=coalesce(attempts,0)+1, agent_name=p_agent_name,
        claimed_agent_id=p_agent_id, lease_expires_at=p_now+interval '10 minutes',
        lease_token=p_lease_token
    where id=p_task_id and status='queued'
    returning * into v_task;
  if not found then
    update public.agents
      set status='idle',current_task=null
      where id=p_agent_id and status='busy' and current_task=v_marker;
    return jsonb_build_object('claimed',false,'reason','task_claimed');
  end if;

  -- Any insert/constraint failure aborts this SQL statement and rolls back both
  -- the task and agent updates above.
  insert into public.agent_runs (
    run_key, task_id, agent_id, lifecycle_profile_id, provider, model,
    status, input_text, started_at
  )
  values (
    p_run_key, p_task_id, p_agent_id, p_lifecycle_profile_id, p_provider, p_model,
    'running', p_input_text, p_now
  )
  returning id into v_run_id;

  return jsonb_build_object(
    'claimed',true,
    'run_id',v_run_id,
    'run_key',p_run_key,
    'task',to_jsonb(v_task),
    'agent',to_jsonb(v_agent)
  );
end;
$$;

-- Fix the earlier recovery routine: agent_runs only permits running/succeeded/failed.
create or replace function public.recover_stale_agent_tasks(p_now timestamptz)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_task record;
  v_count integer := 0;
  v_marker text;
begin
  for v_task in
    select id,claimed_agent_id,lease_token,agent_name
    from public.tasks
    where status='running' and lease_expires_at is not null and lease_expires_at < p_now
    order by id
    for update
  loop
    select 'Running task #'||v_task.id||' · lease '||left(v_task.lease_token,8)||': '||coalesce(title,'Untitled task')
      into v_marker
    from public.tasks where id=v_task.id;

    update public.tasks
      set status='error',progress=0,completed_at=p_now,claimed_agent_id=null,
          lease_expires_at=null,lease_token=null,
          error='Worker lease expired. Inspect saved draft/files before requeueing.'
      where id=v_task.id and lease_token=v_task.lease_token;

    update public.agents
      set status='idle',current_task=null
      where id=v_task.claimed_agent_id and status='busy' and current_task=v_marker;

    update public.agent_runs
      set status='failed',completed_at=p_now,error='Worker lease expired'
      where task_id=v_task.id and status='running';

    v_count := v_count+1;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.claim_agent_task(integer,integer,text,text,timestamptz,bigint,text,text,text,uuid)
  from public, anon, authenticated;
revoke all on function public.recover_stale_agent_tasks(timestamptz)
  from public, anon, authenticated;
grant execute on function public.claim_agent_task(integer,integer,text,text,timestamptz,bigint,text,text,text,uuid)
  to service_role;
grant execute on function public.recover_stale_agent_tasks(timestamptz)
  to service_role;
