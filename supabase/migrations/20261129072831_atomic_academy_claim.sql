-- Claim one Academy candidate atomically so parallel workers never train the same profile.
create or replace function public.claim_next_academy_agent()
returns jsonb
language plpgsql
security definer
set search_path=public
as $function$
declare
  v_agent_id integer;
  v_company_id integer;
  v_training jsonb;
begin
  select p.agent_id,p.company_id
    into v_agent_id,v_company_id
  from public.agent_lifecycle_profiles p
  where p.lifecycle_status='academy'
  order by p.completed_training_cycles asc,
           p.last_evaluated_at asc nulls first,
           p.agent_id asc
  limit 1
  for update skip locked;

  if v_agent_id is null then
    return jsonb_build_object('ok',true,'no_agents',true);
  end if;

  v_training := public.start_agent_training(v_agent_id,'foundation-practical');

  return jsonb_build_object(
    'ok',true,
    'no_agents',false,
    'agent_id',v_agent_id,
    'company_id',v_company_id,
    'training',v_training
  );
end;
$function$;

revoke all on function public.claim_next_academy_agent() from public,anon,authenticated;
grant execute on function public.claim_next_academy_agent() to service_role;
