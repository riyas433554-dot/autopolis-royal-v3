-- Recover an Academy training cycle when its submission/evaluator pipeline fails.
-- Infrastructure failures must not count as agent mistakes or a zero-score assessment.

create or replace function public.fail_agent_training(
  p_agent_id integer,
  p_cycle_id bigint,
  p_reason text default 'Academy training execution failed'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_profile public.agent_lifecycle_profiles%rowtype;
  v_cycle public.agent_training_cycles%rowtype;
  v_reason text;
begin
  if p_agent_id is null or p_agent_id < 1 or p_cycle_id is null or p_cycle_id < 1 then
    return jsonb_build_object('ok', false, 'code', 'invalid_training_reference');
  end if;

  v_reason := left(coalesce(nullif(trim(p_reason), ''), 'Academy training execution failed'), 1000);

  select * into v_profile
  from public.agent_lifecycle_profiles
  where agent_id = p_agent_id
  for update;

  if not found or v_profile.lifecycle_status <> 'training' then
    return jsonb_build_object('ok', false, 'code', 'no_active_training');
  end if;

  select * into v_cycle
  from public.agent_training_cycles
  where id = p_cycle_id
    and agent_id = p_agent_id
    and profile_id = v_profile.id
    and status = 'in_progress'
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'cycle_not_active');
  end if;

  update public.agent_training_cycles
  set status = 'failed',
      feedback = 'System/evaluator failure; retry required: ' || v_reason,
      completed_at = now()
  where id = v_cycle.id;

  update public.agent_lifecycle_profiles
  set lifecycle_status = 'academy',
      updated_at = now()
  where id = v_profile.id;

  update public.agents
  set status = 'idle',
      current_task = 'Academy training interrupted; retry training'
  where id = p_agent_id;

  insert into public.agent_lifecycle_events (
    agent_id, profile_id, event_type, from_status, to_status,
    training_level, score, mistake_count, company_id, training_cycle_id, details
  ) values (
    p_agent_id, v_profile.id, 'training_interrupted', 'training', 'academy',
    v_profile.training_level, null, v_profile.mistakes_this_cycle,
    v_profile.company_id, v_cycle.id,
    jsonb_build_object('reason', v_reason, 'recovery_type', 'system_failure')
  );

  return jsonb_build_object(
    'ok', true,
    'code', 'training_recovered',
    'agent_id', p_agent_id,
    'cycle_id', v_cycle.id,
    'profile_status', 'academy',
    'mistakes_unchanged', true
  );
end;
$$;

revoke all on function public.fail_agent_training(integer, bigint, text) from public, anon, authenticated;
grant execute on function public.fail_agent_training(integer, bigint, text) to service_role;

comment on function public.fail_agent_training(integer, bigint, text) is
  'Marks a failed infrastructure/evaluator cycle as failed without scoring or incrementing agent mistakes, then returns the profile to Academy for retry.';


-- Recover cycles left in progress by a terminated worker after the configured lease.
create or replace function public.recover_stale_agent_training(
  p_stale_after_seconds integer default 3600
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_cycle record;
  v_result jsonb;
  v_scanned integer := 0;
  v_recovered integer := 0;
begin
  if p_stale_after_seconds is null or p_stale_after_seconds < 60 or p_stale_after_seconds > 86400 then
    return jsonb_build_object('ok', false, 'code', 'invalid_training_lease');
  end if;

  for v_cycle in
    select p.agent_id, c.id as cycle_id
    from public.agent_lifecycle_profiles p
    join public.agent_training_cycles c
      on c.profile_id = p.id
     and c.agent_id = p.agent_id
    where p.lifecycle_status = 'training'
      and c.status = 'in_progress'
      and c.started_at is not null
      and c.started_at < now() - make_interval(secs => p_stale_after_seconds)
    order by c.started_at asc
    for update of p skip locked
    limit 100
  loop
    v_scanned := v_scanned + 1;
    v_result := public.fail_agent_training(
      v_cycle.agent_id,
      v_cycle.cycle_id,
      'Training lease expired after ' || p_stale_after_seconds || ' seconds'
    );
    if coalesce((v_result ->> 'ok')::boolean, false) then
      v_recovered := v_recovered + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'scanned', v_scanned,
    'recovered', v_recovered,
    'stale_after_seconds', p_stale_after_seconds
  );
end;
$$;

revoke all on function public.recover_stale_agent_training(integer) from public, anon, authenticated;
grant execute on function public.recover_stale_agent_training(integer) to service_role;

comment on function public.recover_stale_agent_training(integer) is
  'Returns expired in-progress Academy training cycles to the Academy queue without incrementing agent mistakes.';
