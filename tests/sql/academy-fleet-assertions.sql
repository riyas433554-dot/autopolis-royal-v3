-- Assertions run only after the migration succeeds in disposable PostgreSQL.
do $assert$
declare
  v_count integer;
  v_bad integer;
begin
  select count(*) into v_count from public.company_fleet_roster where included=true;
  if v_count<>37 then raise exception 'Expected 37 included companies, got %',v_count; end if;

  select count(*) into v_bad from public.company_fleet_roster
  where included=true and (target_agents<>40 or target_production<>10 or target_specialists<>30);
  if v_bad<>0 then raise exception 'Company roster target mismatch in % rows',v_bad; end if;

  select count(*) into v_count from public.agent_lifecycle_profiles where lifecycle_status='academy';
  if v_count<>2000 then raise exception 'Expected 2,000 Academy candidates/reserve, got %',v_count; end if;

  select count(*) into v_count from public.agent_lifecycle_profiles
  where lifecycle_status='academy' and company_id between 1 and 37;
  if v_count<>1480 then raise exception 'Expected 1,480 company candidates, got %',v_count; end if;

  select count(*) into v_count from public.agent_lifecycle_profiles
  where lifecycle_status='academy' and company_id is null and assigned_building_slug='agent-academy';
  if v_count<>520 then raise exception 'Expected 520 Academy reserve, got %',v_count; end if;

  select count(*) into v_bad from (
    select company_id,count(*) assigned
    from public.agent_lifecycle_profiles
    where lifecycle_status='academy' and company_id between 1 and 37
    group by company_id
    having count(*)<>40
  ) per_company;
  if v_bad<>0 then raise exception 'Expected exactly 40 candidate assignments per company; bad companies %',v_bad; end if;

  select count(*) into v_count from public.agent_lifecycle_profiles p
  join public.agents a on a.id=p.agent_id
  where p.lifecycle_status='inactive'
    and a.code between 'ACAD-RES-2026-1501' and 'ACAD-RES-2026-1516';
  if v_count<>16 then raise exception 'Expected 16 archived surplus identities, got %',v_count; end if;

  select count(*) into v_count from public.company_members;
  if v_count<>17 then raise exception 'Company membership history lost: expected 17 rows, got %',v_count; end if;
  select count(*) into v_count from public.company_members where is_active=true;
  if v_count<>0 then raise exception 'Expected old company memberships deactivated, active rows %',v_count; end if;

  select count(*) into v_count from public.agent_lifecycle_events
  where event_type='company_worker_returned_to_academy';
  if v_count<>17 then raise exception 'Expected 17 company-worker transition events, got %',v_count; end if;

  select count(*) into v_count from public.agent_fleet_transition_backup;
  if v_count<>2016 then raise exception 'Expected 2,016 transition snapshots, got %',v_count; end if;

  select count(*) into v_count from public.company_fleet_roster
  where included=true and review_status='reviewed_with_gaps';
  if v_count<>37 then raise exception 'Expected 37 companies blocked for review gaps, got %',v_count; end if;

  select count(*) into v_count from public.company_fleet_roster
  where included=true and target_agents=40 and target_production=10 and target_specialists=30;
  if v_count<>37 then raise exception 'Expected complete 37x40 target, got % rows',v_count; end if;

  if (select target_capacity from public.agent_fleet_config where id=1)<>2000 then
    raise exception 'Fleet config target_capacity not set to 2,000';
  end if;
  if (select reserve_floor_percent from public.agent_fleet_config where id=1)<>26 then
    raise exception 'Fleet config reserve floor mismatch';
  end if;

  if (select count(*) from public.companies)<>37 then
    raise exception 'Company records changed unexpectedly';
  end if;
end $assert$;

select 'ACADEMY_FLEET_MIGRATION_SMOKE_PASS' as result,
       (select count(*) from public.agent_lifecycle_profiles where lifecycle_status='academy') as academy_candidates,
       (select count(*) from public.agent_lifecycle_profiles where lifecycle_status='academy' and company_id between 1 and 37) as company_candidates,
       (select count(*) from public.agent_lifecycle_profiles where lifecycle_status='academy' and company_id is null) as academy_reserve;
