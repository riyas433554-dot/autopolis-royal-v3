DO $$
DECLARE
  actual bigint;
BEGIN
  SELECT count(*) INTO actual FROM public.buildings;
  IF actual <> 51 THEN RAISE EXCEPTION 'buildings: expected 51, got %', actual; END IF;

  SELECT count(*) INTO actual FROM public.companies;
  IF actual <> 50 THEN RAISE EXCEPTION 'companies: expected 50, got %', actual; END IF;


  SELECT count(*) INTO actual FROM public.agent_role_templates;
  IF actual <> 538 THEN RAISE EXCEPTION 'role templates: expected 538, got %', actual; END IF;
  SELECT count(*) INTO actual FROM public.agent_role_templates WHERE source_agent_key IS NOT NULL;
  IF actual <> 72 THEN RAISE EXCEPTION 'ECC role templates: expected 72, got %', actual; END IF;

  SELECT count(*) INTO actual FROM public.agent_lifecycle_profiles
  WHERE origin = 'ecc_preconfigured';
  IF actual <> 72 THEN RAISE EXCEPTION 'ECC lifecycle profiles: expected 72, got %', actual; END IF;
  SELECT count(*) INTO actual FROM public.agent_lifecycle_profiles
  WHERE origin = 'scratch' AND lifecycle_status = 'company';
  IF actual <> 17 THEN RAISE EXCEPTION 'scratch company profiles: expected 17, got %', actual; END IF;
  SELECT count(*) INTO actual FROM public.agent_lifecycle_profiles
  WHERE origin = 'scratch' AND lifecycle_status = 'academy';
  IF actual <> 1964 THEN RAISE EXCEPTION 'scratch Academy profiles: expected 1964, got %', actual; END IF;

  SELECT count(*) INTO actual FROM public.agent_lifecycle_events WHERE event_type = 'ecc_imported';
  IF actual <> 72 THEN RAISE EXCEPTION 'ECC import events: expected 72, got %', actual; END IF;
  SELECT count(*) INTO actual FROM public.agent_lifecycle_events WHERE event_type = 'academy_enrolled';
  IF actual <> 448 THEN RAISE EXCEPTION 'migration-created Academy enrollment events: expected 448, got %', actual; END IF;
  SELECT count(*) INTO actual FROM public.agent_lifecycle_events WHERE event_type = 'academy_reserve_seeded';
  IF actual <> 1516 THEN RAISE EXCEPTION 'external reserve seed events: expected 1516, got %', actual; END IF;
  SELECT count(*) INTO actual FROM public.agent_lifecycle_events;
  IF actual <> 2036 THEN RAISE EXCEPTION 'lifecycle events: expected 2036, got %', actual; END IF;

  SELECT count(*) INTO actual FROM public.company_members;
  IF actual <> 17 THEN RAISE EXCEPTION 'company_members: expected 17, got %', actual; END IF;

  SELECT count(*) INTO actual FROM public.agents;
  IF actual <> 2054 THEN RAISE EXCEPTION 'agents: expected 2054, got %', actual; END IF;

  SELECT count(*) INTO actual FROM public.agent_lifecycle_profiles;
  IF actual <> 2053 THEN RAISE EXCEPTION 'lifecycle profiles: expected 2053, got %', actual; END IF;

  SELECT count(*) INTO actual FROM public.company_members;
  IF actual <> 17 THEN RAISE EXCEPTION 'company members: expected 17, got %', actual; END IF;

  SELECT count(*) INTO actual FROM public.agent_fleet_memberships;
  IF actual <> 2054 THEN RAISE EXCEPTION 'fleet memberships: expected 2054, got %', actual; END IF;

  -- The applied migrations seed the original 18 tasks. The remaining live
  -- production rows (IDs 21–52) are operational tasks created later through
  -- the application and are intentionally not treated as migration fixtures.
  SELECT count(*) INTO actual FROM public.tasks WHERE id BETWEEN 1 AND 18;
  IF actual <> 18 THEN RAISE EXCEPTION 'migration-seeded tasks: expected 18, got %', actual; END IF;

  SELECT count(*) INTO actual FROM public.agent_training_cycles;
  IF actual <> 1999 THEN RAISE EXCEPTION 'training cycles: expected 1999, got %', actual; END IF;

  SELECT count(*) INTO actual
  FROM information_schema.tables
  WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
  IF actual <> 32 THEN RAISE EXCEPTION 'public base tables: expected 32, got %', actual; END IF;

  SELECT count(*) INTO actual
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity;
  IF actual <> 32 THEN RAISE EXCEPTION 'public RLS tables: expected 32, got %', actual; END IF;

  SELECT count(*) INTO actual FROM pg_policies WHERE schemaname = 'public';
  IF actual <> 0 THEN RAISE EXCEPTION 'public policies: expected 0, got %', actual; END IF;

  SELECT count(*) INTO actual
  FROM storage.buckets
  WHERE id IN ('autopolis-media-tool-artifacts', 'autopolis-media-tool-inputs');
  IF actual <> 2 THEN RAISE EXCEPTION 'private media buckets: expected 2, got %', actual; END IF;

  SELECT count(*) INTO actual FROM public.agent_fleet_config
  WHERE target_capacity = 650 AND reserve_floor_percent = 15 AND max_parallel_jobs = 8;
  IF actual <> 1 THEN RAISE EXCEPTION 'expected live fleet config 650/15/8'; END IF;

  IF to_regclass('autopolis_private.media_tool_jobs') IS NULL THEN
    RAISE EXCEPTION 'missing autopolis_private.media_tool_jobs';
  END IF;
  IF to_regclass('autopolis_private.media_tool_task_assets') IS NULL THEN
    RAISE EXCEPTION 'missing autopolis_private.media_tool_task_assets';
  END IF;
  IF to_regclass('public.social_publish_jobs') IS NULL THEN
    RAISE EXCEPTION 'missing public.social_publish_jobs';
  END IF;
  IF to_regclass('public.video_render_jobs') IS NULL THEN
    RAISE EXCEPTION 'missing public.video_render_jobs';
  END IF;
  IF to_regclass('pgmq.q_autopolis_video_render') IS NULL THEN
    RAISE EXCEPTION 'missing pgmq queue table';
  END IF;
  IF to_regclass('pgmq.a_autopolis_video_render') IS NULL THEN
    RAISE EXCEPTION 'missing pgmq archive table';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pgmq.list_queues() WHERE queue_name = 'autopolis_video_render') THEN
    RAISE EXCEPTION 'missing autopolis_video_render queue';
  END IF;

  IF to_regprocedure('public.claim_next_academy_agent()') IS NULL THEN
    RAISE EXCEPTION 'missing claim_next_academy_agent()';
  END IF;
  IF to_regprocedure('public.sync_agent_fleet_membership()') IS NULL THEN
    RAISE EXCEPTION 'missing sync_agent_fleet_membership()';
  END IF;
  IF to_regprocedure('public.autopolis_claim_video_render(integer,integer)') IS NULL THEN
    RAISE EXCEPTION 'missing autopolis_claim_video_render(integer,integer)';
  END IF;
  IF to_regprocedure('public.autopolis_enqueue_video_render(bigint,uuid,text,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'missing autopolis_enqueue_video_render(bigint,uuid,text,jsonb)';
  END IF;

  IF to_regclass('public.company_fleet_roster') IS NOT NULL
     OR to_regclass('public.agent_fleet_transition_backup') IS NOT NULL THEN
    RAISE EXCEPTION 'unapplied PR #39 candidate objects appeared in applied-chain replay';
  END IF;
  IF to_regclass('public.youtube_publish_jobs') IS NOT NULL THEN
    RAISE EXCEPTION 'main-only youtube_publish_jobs migration was incorrectly included';
  END IF;
END
$$;

SELECT version() AS postgres_version,
       (SELECT extversion FROM pg_extension WHERE extname = 'pgmq') AS pgmq_version,
       (SELECT count(*) FROM pgmq.list_queues() WHERE queue_name = 'autopolis_video_render') AS expected_queue_count;
