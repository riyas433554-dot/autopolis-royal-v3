DO $$
DECLARE
  v_count bigint;
BEGIN
  IF to_regclass('public.company_fleet_roster') IS NOT NULL
     OR to_regclass('public.agent_fleet_transition_backup') IS NOT NULL THEN
    RAISE EXCEPTION 'candidate objects unexpectedly exist before candidate migration';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_profiles
  WHERE lifecycle_status='company';
  IF v_count <> 17 THEN
    RAISE EXCEPTION 'baseline company profiles: expected 17, got %', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_profiles
  WHERE lifecycle_status='academy';
  IF v_count <> 1999 THEN
    RAISE EXCEPTION 'baseline Academy profiles: expected 1999, got %', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.company_members
  WHERE is_active=true;
  IF v_count <> 17 THEN
    RAISE EXCEPTION 'baseline active company memberships: expected 17, got %', v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_fleet_config
  WHERE target_capacity=650 AND reserve_floor_percent=15 AND max_parallel_jobs=8;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'baseline fleet config is not 650/15/8';
  END IF;
END
$$;
