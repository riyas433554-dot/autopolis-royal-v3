-- Fix claim ordering: lock/validate the queued task before marking an agent busy.
-- This prevents nonexistent/already-claimed task IDs from leaving an agent busy
-- with a NULL current_task marker that cannot be cleaned up.
create or replace function public.claim_agent_task(
  p_task_id integer,
  p_agent_id integer,
  p_agent_name text,
  p_lease_token text,
  p_now timestamptz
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
begin
  if nullif(trim(p_lease_token), '') is null then
    return jsonb_build_object('claimed',false,'reason','invalid_lease_token');
  end if;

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

  return jsonb_build_object('claimed',true,'task',to_jsonb(v_task),'agent',to_jsonb(v_agent));
end;
$$;

revoke all on function public.claim_agent_task(integer,integer,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.claim_agent_task(integer,integer,text,text,timestamptz) to service_role;
