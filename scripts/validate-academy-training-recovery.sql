-- Runs after the full local Supabase migration chain has been applied.
DO $$
DECLARE
  v_agent_id integer;
  v_profile_id bigint;
  v_cycle_id bigint;
  v_result jsonb;
  v_profile_status text;
  v_cycle_status text;
  v_cycle_score numeric;
  v_cycle_mistakes integer;
  v_profile_mistakes integer;
  v_lifetime_mistakes integer;
  v_agent_status text;
  v_current_task text;
  v_event_count integer;
BEGIN
  INSERT INTO public.agents (name, role, status, current_task)
  VALUES ('Academy Recovery Test', 'QA Evaluator', 'training', 'test recovery')
  RETURNING id INTO v_agent_id;

  INSERT INTO public.agent_lifecycle_profiles (
    agent_id, origin, lifecycle_status, training_level, training_track,
    mistakes_this_cycle, lifetime_mistakes
  ) VALUES (
    v_agent_id, 'scratch', 'training', 2, 'recovery-test', 3, 5
  )
  RETURNING id INTO v_profile_id;

  INSERT INTO public.agent_training_cycles (
    agent_id, profile_id, level, track, cycle_number, status, mistakes
  ) VALUES (
    v_agent_id, v_profile_id, 2, 'recovery-test', 1, 'in_progress', 3
  )
  RETURNING id INTO v_cycle_id;

  v_result := public.fail_agent_training(v_agent_id, v_cycle_id, 'provider timeout');
  IF coalesce((v_result ->> 'ok')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'fail_agent_training did not recover the cycle: %', v_result;
  END IF;

  SELECT lifecycle_status, mistakes_this_cycle, lifetime_mistakes
  INTO v_profile_status, v_profile_mistakes, v_lifetime_mistakes
  FROM public.agent_lifecycle_profiles
  WHERE id = v_profile_id;

  IF v_profile_status <> 'academy' OR v_profile_mistakes <> 3 OR v_lifetime_mistakes <> 5 THEN
    RAISE EXCEPTION 'Profile did not return to Academy without penalty: status %, mistakes %, lifetime %',
      v_profile_status, v_profile_mistakes, v_lifetime_mistakes;
  END IF;

  SELECT status, score, mistakes
  INTO v_cycle_status, v_cycle_score, v_cycle_mistakes
  FROM public.agent_training_cycles
  WHERE id = v_cycle_id;

  IF v_cycle_status <> 'failed' OR v_cycle_score IS NOT NULL OR v_cycle_mistakes <> 3 THEN
    RAISE EXCEPTION 'System failure was incorrectly scored as agent failure: status %, score %, mistakes %',
      v_cycle_status, v_cycle_score, v_cycle_mistakes;
  END IF;

  SELECT status, current_task INTO v_agent_status, v_current_task
  FROM public.agents
  WHERE id = v_agent_id;

  IF v_agent_status <> 'idle' OR v_current_task NOT LIKE 'Academy training interrupted%' THEN
    RAISE EXCEPTION 'Agent was not returned to idle retry state: status %, task %',
      v_agent_status, v_current_task;
  END IF;

  SELECT count(*) INTO v_event_count
  FROM public.agent_lifecycle_events
  WHERE agent_id = v_agent_id
    AND training_cycle_id = v_cycle_id
    AND event_type = 'training_interrupted';

  IF v_event_count <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one training_interrupted event, got %', v_event_count;
  END IF;

  v_result := public.fail_agent_training(v_agent_id, v_cycle_id, 'duplicate recovery');
  IF coalesce((v_result ->> 'ok')::boolean, true) IS NOT FALSE THEN
    RAISE EXCEPTION 'Recovery RPC was not idempotent: %', v_result;
  END IF;
END;
$$;

DO $$
DECLARE
  v_agent_id integer;
  v_profile_id bigint;
  v_cycle_id bigint;
  v_result jsonb;
  v_profile_status text;
  v_cycle_status text;
  v_cycle_score numeric;
  v_cycle_mistakes integer;
  v_profile_mistakes integer;
  v_lifetime_mistakes integer;
  v_agent_status text;
  v_event_count integer;
BEGIN
  INSERT INTO public.agents (name, role, status, current_task)
  VALUES ('Academy Stale Lease Test', 'QA Evaluator', 'training', 'stale lease')
  RETURNING id INTO v_agent_id;

  INSERT INTO public.agent_lifecycle_profiles (
    agent_id, origin, lifecycle_status, training_level, training_track,
    mistakes_this_cycle, lifetime_mistakes
  ) VALUES (
    v_agent_id, 'scratch', 'training', 1, 'stale-recovery-test', 2, 4
  )
  RETURNING id INTO v_profile_id;

  INSERT INTO public.agent_training_cycles (
    agent_id, profile_id, level, track, cycle_number, status, mistakes, started_at
  ) VALUES (
    v_agent_id, v_profile_id, 1, 'stale-recovery-test', 1, 'in_progress', 2, now() - interval '2 hours'
  )
  RETURNING id INTO v_cycle_id;

  v_result := public.recover_stale_agent_training(3600);
  IF coalesce((v_result ->> 'ok')::boolean, false) IS NOT TRUE
     OR coalesce((v_result ->> 'recovered')::integer, 0) <> 1 THEN
    RAISE EXCEPTION 'Stale training lease was not recovered: %', v_result;
  END IF;

  SELECT lifecycle_status, mistakes_this_cycle, lifetime_mistakes
  INTO v_profile_status, v_profile_mistakes, v_lifetime_mistakes
  FROM public.agent_lifecycle_profiles
  WHERE id = v_profile_id;

  SELECT status, score, mistakes
  INTO v_cycle_status, v_cycle_score, v_cycle_mistakes
  FROM public.agent_training_cycles
  WHERE id = v_cycle_id;

  SELECT status INTO v_agent_status
  FROM public.agents
  WHERE id = v_agent_id;

  SELECT count(*) INTO v_event_count
  FROM public.agent_lifecycle_events
  WHERE agent_id = v_agent_id
    AND training_cycle_id = v_cycle_id
    AND event_type = 'training_interrupted';

  IF v_profile_status <> 'academy'
     OR v_profile_mistakes <> 2
     OR v_lifetime_mistakes <> 4
     OR v_cycle_status <> 'failed'
     OR v_cycle_score IS NOT NULL
     OR v_cycle_mistakes <> 2
     OR v_agent_status <> 'idle'
     OR v_event_count <> 1 THEN
    RAISE EXCEPTION 'Stale recovery changed training state incorrectly: profile %, cycle %, score %, mistakes %, agent %, events %',
      v_profile_status, v_cycle_status, v_cycle_score, v_cycle_mistakes, v_agent_status, v_event_count;
  END IF;

  v_result := public.recover_stale_agent_training(30);
  IF coalesce((v_result ->> 'code'), '') <> 'invalid_training_lease' THEN
    RAISE EXCEPTION 'Invalid lease duration was not rejected: %', v_result;
  END IF;
END;
$$;
