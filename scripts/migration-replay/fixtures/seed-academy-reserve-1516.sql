-- Reconstructed 1,516-agent Academy reserve seed fixture.
-- Original 2026-11-29 bulk-seed command was not preserved. This deterministic
-- fixture is reconstructed from read-only production rows: IDs 539-2054,
-- profiles 538-2053, cycles 484-1999, memberships 539-2054, events 521-2036.
-- Role/department rotation and every repeated field were checked against all
-- 1,516 live rows. This is test-only; it is not a production migration.

BEGIN;

DO $$
BEGIN
  IF (SELECT count(*) FROM public.agents) <> 538
     OR (SELECT max(id) FROM public.agents) <> 538 THEN
    RAISE EXCEPTION 'reserve fixture precondition failed: expected 538 agents, max id 538';
  END IF;
  IF (SELECT count(*) FROM public.agent_lifecycle_profiles) <> 537
     OR (SELECT max(id) FROM public.agent_lifecycle_profiles) <> 537 THEN
    RAISE EXCEPTION 'reserve fixture precondition failed: expected 537 lifecycle profiles, max id 537';
  END IF;
  IF (SELECT count(*) FROM public.agent_fleet_memberships) <> 538 THEN
    RAISE EXCEPTION 'reserve fixture precondition failed: expected 538 fleet memberships';
  END IF;
  IF (SELECT count(*) FROM public.agent_training_cycles) <> 483
     OR (SELECT max(id) FROM public.agent_training_cycles) <> 483 THEN
    RAISE EXCEPTION 'reserve fixture precondition failed: expected 483 training cycles, max id 483';
  END IF;
  IF (SELECT count(*) FROM public.agent_lifecycle_events) <> 520
     OR (SELECT max(id) FROM public.agent_lifecycle_events) <> 520 THEN
    RAISE EXCEPTION 'reserve fixture precondition failed: expected 520 lifecycle events, max id 520';
  END IF;
END
$$;

WITH role_catalog(slot, role_name, department) AS (
  VALUES
    (1,'Software Engineering Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Engineering'),
    (2,'Godot Game Developer Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Game Development'),
    (3,'Blender 3D Artist Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','3D and CGI'),
    (4,'Video Editor Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Video Production'),
    (5,'Motion Graphics Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Motion Design'),
    (6,'VFX Artist Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Visual Effects'),
    (7,'Animation Artist Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Animation'),
    (8,'Storyboard and Previsualization Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Film Production'),
    (9,'AI Workflow Research Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Applied AI'),
    (10,'Research Analyst Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Research'),
    (11,'Product Designer Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Product Design'),
    (12,'UI UX Designer Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Design'),
    (13,'Technical Artist Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Game Art'),
    (14,'Sound Designer Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Audio'),
    (15,'Music Production Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Audio'),
    (16,'QA and Test Engineer Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Quality'),
    (17,'Automation Engineer Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Automation'),
    (18,'Security Analyst Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Security'),
    (19,'Data Analyst Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Data'),
    (20,'Documentation Specialist Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Documentation'),
    (21,'Content Writer Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Content'),
    (22,'Creative Director Assistant Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Creative Direction'),
    (23,'Production Coordinator Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Production'),
    (24,'Project Planner Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Operations'),
    (25,'Performance Optimization Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Engineering'),
    (26,'Localization Specialist Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Localization'),
    (27,'Digital Marketing Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Marketing'),
    (28,'Social Video Creator Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Social Content'),
    (29,'Human Editing and QC Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Editorial Quality'),
    (30,'Independent Examiner Trainee. Academy-only candidate: complete curriculum, practical assignments, tool-based work and independent examination before company placement.','Academy Assessment')
),
seed AS (
  SELECT n,
         538 + n AS agent_id,
         537 + n AS profile_id,
         483 + n AS cycle_id,
         520 + n AS event_id,
         rc.role_name,
         rc.department
  FROM generate_series(1, 1516) AS g(n)
  JOIN role_catalog rc ON rc.slot = ((n - 1) % 30) + 1
),
stamp AS (
  SELECT '2026-11-29 09:49:37.079945+00'::timestamptz AS created_at
)
INSERT INTO public.agents
  (id, name, code, role, department, building_slug, status, current_task, avatar_color)
SELECT s.agent_id,
       'Academy Reserve Agent ' || lpad(s.n::text, 4, '0'),
       'ACAD-RES-2026-' || lpad(s.n::text, 4, '0'),
       s.role_name,
       s.department,
       'agent-academy',
       'idle',
       'Enrolled in Academy foundation; not hired or assigned to a company',
       '#c9a227'
FROM seed s;

WITH seed AS (
  SELECT n, 538 + n AS agent_id, 537 + n AS profile_id
  FROM generate_series(1, 1516) AS g(n)
),
stamp AS (
  SELECT '2026-11-29 09:49:37.079945+00'::timestamptz AS created_at
)
INSERT INTO public.agent_lifecycle_profiles
  (id, agent_id, origin, source_repo, source_agent_key, lifecycle_status,
   training_level, training_track, company_id, current_score,
   mistakes_this_cycle, lifetime_mistakes, completed_training_cycles,
   last_training_score, last_evaluated_at, created_at, updated_at,
   source_path, source_blob_sha, source_description, source_tools, source_model,
   assigned_building_slug, assignment_duty, role_template_id)
SELECT s.profile_id, s.agent_id, 'scratch', NULL, NULL, 'academy',
       0, 'academy-foundation-practical', NULL, 0,
       0, 0, 0, NULL, NULL, t.created_at, t.created_at,
       NULL, NULL, NULL, NULL, NULL,
       'agent-academy',
       'Study and complete practical work; remain Academy reserve until company review and independent pass.',
       NULL
FROM seed s CROSS JOIN stamp t;

WITH seed AS (
  SELECT n, 538 + n AS agent_id
  FROM generate_series(1, 1516) AS g(n)
),
stamp AS (
  SELECT '2026-11-29 09:49:37.079945+00'::timestamptz AS created_at
)
INSERT INTO public.agent_fleet_memberships
  (agent_id, role_template_id, pool_status, assigned_building_slug,
   last_claimed_at, created_at, updated_at)
SELECT s.agent_id, NULL, 'bench', 'agent-academy', NULL, t.created_at, t.created_at
FROM seed s CROSS JOIN stamp t;

WITH seed AS (
  SELECT n, 538 + n AS agent_id, 537 + n AS profile_id, 483 + n AS cycle_id
  FROM generate_series(1, 1516) AS g(n)
),
stamp AS (
  SELECT '2026-11-29 09:49:37.079945+00'::timestamptz AS created_at
)
INSERT INTO public.agent_training_cycles
  (id, agent_id, profile_id, level, track, cycle_number, status,
   score, mistakes, feedback, enrolled_at, started_at, completed_at,
   created_at, submission, evaluation, evaluator_model)
SELECT s.cycle_id, s.agent_id, s.profile_id, 0, 'academy-foundation-practical',
       1, 'enrolled', NULL, 0, NULL, t.created_at, NULL, NULL,
       t.created_at, NULL, NULL, NULL
FROM seed s CROSS JOIN stamp t;

WITH seed AS (
  SELECT n, 538 + n AS agent_id, 537 + n AS profile_id,
         483 + n AS cycle_id, 520 + n AS event_id
  FROM generate_series(1, 1516) AS g(n)
),
stamp AS (
  SELECT '2026-11-29 09:49:37.079945+00'::timestamptz AS created_at
)
INSERT INTO public.agent_lifecycle_events
  (id, agent_id, profile_id, event_type, from_status, to_status,
   training_level, score, mistake_count, company_id, training_cycle_id,
   details, created_at)
SELECT s.event_id, s.agent_id, s.profile_id, 'academy_reserve_seeded',
       NULL, 'academy', 0, NULL, NULL, NULL, s.cycle_id,
       jsonb_build_object(
         'company_id', NULL,
         'reserve_only', true,
         'academy_target', 2000,
         'company_hire_gate', 'company_review_and_independent_practical_pass',
         'role_based_curriculum', true
       ),
       t.created_at
FROM seed s CROSS JOIN stamp t;

SELECT setval(pg_get_serial_sequence('public.agents','id'), 2054);
SELECT setval(pg_get_serial_sequence('public.agent_lifecycle_profiles','id'), 2053);
SELECT setval(pg_get_serial_sequence('public.agent_training_cycles','id'), 1999);
SELECT setval(pg_get_serial_sequence('public.agent_lifecycle_events','id'), 2036);

DO $$
BEGIN
  IF (SELECT count(*) FROM public.agents) <> 2054 THEN RAISE EXCEPTION 'expected 2054 agents'; END IF;
  IF (SELECT count(*) FROM public.agent_lifecycle_profiles) <> 2053 THEN RAISE EXCEPTION 'expected 2053 lifecycle profiles'; END IF;
  IF (SELECT count(*) FROM public.agent_fleet_memberships) <> 2054 THEN RAISE EXCEPTION 'expected 2054 fleet memberships'; END IF;
  IF (SELECT count(*) FROM public.agent_training_cycles) <> 1999 THEN RAISE EXCEPTION 'expected 1999 training cycles'; END IF;
  IF (SELECT count(*) FROM public.agent_lifecycle_events WHERE event_type='academy_reserve_seeded') <> 1516 THEN
    RAISE EXCEPTION 'expected 1516 academy_reserve_seeded events';
  END IF;
END
$$;

COMMIT;
