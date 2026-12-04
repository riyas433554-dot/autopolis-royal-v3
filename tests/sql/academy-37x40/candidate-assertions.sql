DO $$
DECLARE
  v_count bigint;
  v_bad bigint;
BEGIN
  SELECT count(*) INTO v_count FROM public.company_fleet_roster;
  IF v_count <> 50 THEN RAISE EXCEPTION 'roster rows: expected 50, got %',v_count; END IF;

  SELECT count(*) INTO v_count FROM public.company_fleet_roster
  WHERE included=true AND target_agents=40 AND target_production=10
    AND target_specialists=30 AND review_status='reviewed_with_gaps';
  IF v_count <> 37 THEN RAISE EXCEPTION 'included roster rows: expected 37, got %',v_count; END IF;

  SELECT count(*) INTO v_count FROM public.company_fleet_roster
  WHERE included=false AND target_agents=0 AND target_production=0
    AND target_specialists=0 AND review_status='out_of_scope_preserved';
  IF v_count <> 13 THEN RAISE EXCEPTION 'preserved roster rows: expected 13, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_profiles
  WHERE lifecycle_status='academy' AND company_id IS NOT NULL;
  IF v_count <> 1480 THEN RAISE EXCEPTION 'company candidates: expected 1480, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_profiles
  WHERE lifecycle_status='academy' AND company_id IS NULL
    AND assigned_building_slug='agent-academy';
  IF v_count <> 520 THEN RAISE EXCEPTION 'Academy reserve: expected 520, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_profiles
  WHERE lifecycle_status='academy';
  IF v_count <> 2000 THEN RAISE EXCEPTION 'Academy workforce: expected 2000, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_profiles
  WHERE lifecycle_status='inactive';
  IF v_count <> 16 THEN RAISE EXCEPTION 'archived reserve profiles: expected 16, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agents a
  JOIN public.agent_lifecycle_profiles p ON p.agent_id=a.id
  WHERE a.code BETWEEN 'ACAD-RES-2026-1501' AND 'ACAD-RES-2026-1516'
    AND p.lifecycle_status='inactive' AND a.status='inactive';
  IF v_count <> 16 THEN RAISE EXCEPTION 'archived reserve identities: expected 16, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agents a
  JOIN public.agent_lifecycle_profiles p ON p.agent_id=a.id
  JOIN public.agent_training_cycles tc ON tc.agent_id=a.id
  WHERE a.code BETWEEN 'ACAD-RES-2026-1501' AND 'ACAD-RES-2026-1516'
    AND p.lifecycle_status='inactive' AND tc.status='withdrawn';
  IF v_count <> 16 THEN RAISE EXCEPTION 'archived reserve cycles must be withdrawn: expected 16, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_events
  WHERE event_type='academy_reserve_archived';
  IF v_count <> 16 THEN RAISE EXCEPTION 'archive lifecycle events: expected 16, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_role_templates
  WHERE template_key LIKE 'company-fleet:v1:%';
  IF v_count <> 40 THEN RAISE EXCEPTION 'company fleet role templates: expected 40, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_profiles
  WHERE lifecycle_status='academy' AND company_id BETWEEN 1 AND 37
    AND role_template_id IS NOT NULL;
  IF v_count <> 1480 THEN RAISE EXCEPTION 'company candidates with role templates: expected 1480, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_fleet_memberships fm
  JOIN public.agent_lifecycle_profiles p ON p.agent_id=fm.agent_id
  WHERE p.lifecycle_status='academy' AND p.company_id BETWEEN 1 AND 37
    AND fm.role_template_id IS DISTINCT FROM p.role_template_id;
  IF v_count <> 0 THEN RAISE EXCEPTION 'company candidate fleet role-template mismatches: %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_profiles
  WHERE lifecycle_status='company';
  IF v_count <> 0 THEN RAISE EXCEPTION 'candidate unexpectedly hired company workers: %',v_count; END IF;

  SELECT count(*) INTO v_count FROM public.company_members WHERE is_active=true;
  IF v_count <> 0 THEN RAISE EXCEPTION 'candidate unexpectedly left active company memberships: %',v_count; END IF;

  SELECT count(*) INTO v_count FROM public.company_members;
  IF v_count <> 17 THEN RAISE EXCEPTION 'company membership history should retain 17 rows, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_events
  WHERE event_type='company_worker_returned_to_academy';
  IF v_count <> 17 THEN RAISE EXCEPTION 'company worker transition events: expected 17, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_fleet_transition_backup
  WHERE snapshot->'profile'->>'lifecycle_status'='company';
  IF v_count <> 17 THEN RAISE EXCEPTION 'company worker backups: expected 17, got %',v_count; END IF;

  SELECT count(*) INTO v_count FROM public.agent_fleet_transition_backup;
  IF v_count <> 2016 THEN RAISE EXCEPTION 'transition backups: expected 2016, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_profiles p
  JOIN public.companies c ON c.id=p.company_id
  WHERE p.lifecycle_status='academy'
    AND c.id BETWEEN 1 AND 37
    AND p.assigned_building_slug=c.building_slug;
  IF v_count <> 1480 THEN RAISE EXCEPTION 'company candidate building links: expected 1480, got %',v_count; END IF;

  SELECT count(*) INTO v_bad
  FROM (
    SELECT p.company_id,count(*) n
    FROM public.agent_lifecycle_profiles p
    WHERE p.lifecycle_status='academy' AND p.company_id BETWEEN 1 AND 37
    GROUP BY p.company_id
    HAVING count(*)<>40
  ) x;
  IF v_bad <> 0 THEN RAISE EXCEPTION 'companies without exactly 40 candidate seats: %',v_bad; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_profiles
  WHERE lifecycle_status='academy' AND company_id BETWEEN 1 AND 37
    AND assignment_duty LIKE 'Production Worker %';
  IF v_count <> 370 THEN RAISE EXCEPTION 'production worker seats: expected 370, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_profiles
  WHERE lifecycle_status='academy' AND company_id BETWEEN 1 AND 37
    AND assignment_duty NOT LIKE 'Production Worker %';
  IF v_count <> 1110 THEN RAISE EXCEPTION 'specialist seats: expected 1110, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_profiles
  WHERE lifecycle_status='city_staff';
  IF v_count <> 37 THEN RAISE EXCEPTION 'city staff profiles: expected 37, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_fleet_memberships fm
  JOIN public.agent_lifecycle_profiles p ON p.agent_id=fm.agent_id
  WHERE p.lifecycle_status='city_staff' AND fm.pool_status='active';
  IF v_count <> 37 THEN RAISE EXCEPTION 'city staff active memberships: expected 37, got %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_fleet_config
  WHERE target_capacity=2000 AND reserve_floor_percent=26 AND max_parallel_jobs=8;
  IF v_count <> 1 THEN RAISE EXCEPTION 'candidate fleet config is not 2000/26/8'; END IF;

  SELECT count(*) INTO v_count FROM public.company_fleet_roster
  WHERE included=true AND review_status='ready';
  IF v_count <> 0 THEN RAISE EXCEPTION 'companies should remain blocked pending readiness review: %',v_count; END IF;

  SELECT count(*) INTO v_count FROM public.agent_lifecycle_events
  WHERE event_type='company_hired';
  IF v_count <> 0 THEN RAISE EXCEPTION 'candidate should not hire anyone automatically: %',v_count; END IF;

  -- A stale membership cannot reactivate an unqualified worker.
  BEGIN
    PERFORM public.set_company_member_active(1,true);
    RAISE EXCEPTION 'activation gate unexpectedly allowed an Academy worker';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'Agent is not Academy-qualified%' THEN RAISE; END IF;
  END;

  -- Academy candidates cannot be hired before passing practical assessment.
  BEGIN
    PERFORM public.hire_lifecycle_agent(539,1);
    RAISE EXCEPTION 'hire gate unexpectedly allowed an unqualified candidate';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'Agent must pass Academy%' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.promote_academy_agent_level(539);
    RAISE EXCEPTION 'promotion gate unexpectedly allowed an unqualified candidate';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'Agent must pass a practical cycle%' THEN RAISE; END IF;
  END;
END
$$;
