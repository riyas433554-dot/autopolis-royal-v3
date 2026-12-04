-- Proposed follow-up corrections for the unrun PR #39 candidate.
-- Test-only: applied only after the exact candidate migration in disposable CI.
-- 1) Close training cycles for archived reserve identities without deleting evidence.
-- 2) Add lifecycle audit events for those archive transitions.
-- 3) Give every company candidate a reusable fleet role template; preserve any
--    existing source-specific role_template_id rather than overwriting it.

BEGIN;

WITH archived AS (
  SELECT a.id agent_id,p.id profile_id,p.training_level,tc.id cycle_id,
         tc.status old_cycle_status
  FROM public.agents a
  JOIN public.agent_lifecycle_profiles p ON p.agent_id=a.id
  JOIN public.agent_training_cycles tc ON tc.agent_id=a.id
  WHERE a.code BETWEEN 'ACAD-RES-2026-1501' AND 'ACAD-RES-2026-1516'
    AND p.lifecycle_status='inactive'
)
UPDATE public.agent_training_cycles tc
SET status='withdrawn',
    feedback=concat_ws(E'\n',nullif(tc.feedback,''),'Cycle withdrawn because this reserve identity was archived by the 37x40 workforce reconciliation; submission/evaluation history retained.')
FROM archived a
WHERE tc.id=a.cycle_id
  AND tc.status='enrolled';

INSERT INTO public.agent_lifecycle_events
  (agent_id,profile_id,event_type,from_status,to_status,training_level,
   score,mistake_count,company_id,training_cycle_id,details,created_at)
SELECT a.agent_id,a.profile_id,'academy_reserve_archived','academy','inactive',
       a.training_level,tc.score,tc.mistakes,NULL,tc.id,
       jsonb_build_object(
         'reason','surplus reserve identity excluded from 2000-person workforce target',
         'previous_cycle_status',a.old_cycle_status,
         'cycle_status_after','withdrawn',
         'preserve_submission_and_evaluation',true
       ),
       now()
FROM (
  SELECT ag.id agent_id,p.id profile_id,p.training_level,tc.id cycle_id,tc.status old_cycle_status
  FROM public.agents ag
  JOIN public.agent_lifecycle_profiles p ON p.agent_id=ag.id
  JOIN public.agent_training_cycles tc ON tc.agent_id=ag.id
  WHERE ag.code BETWEEN 'ACAD-RES-2026-1501' AND 'ACAD-RES-2026-1516'
    AND p.lifecycle_status='inactive'
) a
JOIN public.agent_training_cycles tc ON tc.id=a.cycle_id
WHERE tc.status='withdrawn'
  AND NOT EXISTS (
    SELECT 1 FROM public.agent_lifecycle_events e
    WHERE e.agent_id=a.agent_id AND e.event_type='academy_reserve_archived'
  );

WITH role_names AS (
  SELECT DISTINCT a.role AS role_name
  FROM public.agent_lifecycle_profiles p
  JOIN public.agents a ON a.id=p.agent_id
  WHERE p.lifecycle_status='academy' AND p.company_id BETWEEN 1 AND 37
), role_templates AS (
  SELECT role_name,
         'company-fleet:v1:' || regexp_replace(lower(role_name),'[^a-z0-9]+','-','g') AS template_key
  FROM role_names
)
INSERT INTO public.agent_role_templates
  (template_key,role_name,department,default_building_slug)
SELECT template_key,role_name,'Company Workforce',NULL
FROM role_templates
ON CONFLICT(template_key) DO NOTHING;

UPDATE public.agent_lifecycle_profiles p
SET role_template_id=t.id,updated_at=now()
FROM public.agents a
JOIN public.agent_role_templates t
  ON t.template_key='company-fleet:v1:' ||
     regexp_replace(lower(a.role),'[^a-z0-9]+','-','g')
WHERE p.agent_id=a.id
  AND p.lifecycle_status='academy'
  AND p.company_id BETWEEN 1 AND 37
  AND p.role_template_id IS NULL;

UPDATE public.agent_fleet_memberships fm
SET role_template_id=p.role_template_id,updated_at=now()
FROM public.agent_lifecycle_profiles p
WHERE fm.agent_id=p.agent_id
  AND p.lifecycle_status='academy'
  AND p.company_id BETWEEN 1 AND 37
  AND p.role_template_id IS NOT NULL
  AND fm.role_template_id IS DISTINCT FROM p.role_template_id;

DO $$
DECLARE
  v_count integer;
BEGIN
  SELECT count(*) INTO v_count
  FROM public.agents a
  JOIN public.agent_lifecycle_profiles p ON p.agent_id=a.id
  JOIN public.agent_training_cycles tc ON tc.agent_id=a.id
  WHERE a.code BETWEEN 'ACAD-RES-2026-1501' AND 'ACAD-RES-2026-1516'
    AND p.lifecycle_status='inactive'
    AND tc.status='withdrawn';
  IF v_count <> 16 THEN
    RAISE EXCEPTION 'expected 16 archived reserve cycles withdrawn, got %',v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_events
  WHERE event_type='academy_reserve_archived';
  IF v_count <> 16 THEN
    RAISE EXCEPTION 'expected 16 reserve archive lifecycle events, got %',v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_lifecycle_profiles
  WHERE lifecycle_status='academy' AND company_id BETWEEN 1 AND 37
    AND role_template_id IS NOT NULL;
  IF v_count <> 1480 THEN
    RAISE EXCEPTION 'expected all 1480 company candidates to have role templates, got %',v_count;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.agent_fleet_memberships fm
  JOIN public.agent_lifecycle_profiles p ON p.agent_id=fm.agent_id
  WHERE p.lifecycle_status='academy' AND p.company_id BETWEEN 1 AND 37
    AND fm.role_template_id IS DISTINCT FROM p.role_template_id;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'fleet membership role template mismatch rows: %',v_count;
  END IF;
END
$$;

COMMIT;
