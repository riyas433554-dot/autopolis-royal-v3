-- Non-blocking diagnostics for data semantics that need owner review.
SELECT
  count(*) FILTER (WHERE p.lifecycle_status='inactive') AS inactive_reserve_profiles,
  count(*) FILTER (WHERE tc.status='enrolled') AS enrolled_cycles_retained_for_archived_reserve
FROM public.agents a
JOIN public.agent_lifecycle_profiles p ON p.agent_id=a.id
LEFT JOIN public.agent_training_cycles tc ON tc.agent_id=a.id
WHERE a.code BETWEEN 'ACAD-RES-2026-1501' AND 'ACAD-RES-2026-1516';

SELECT event_type,count(*) AS event_count
FROM public.agent_lifecycle_events
WHERE event_type IN ('company_worker_returned_to_academy','academy_reserve_archived')
GROUP BY event_type
ORDER BY event_type;

SELECT
  count(*) FILTER (WHERE p.role_template_id IS NOT NULL) AS company_candidates_with_role_template,
  count(*) FILTER (WHERE p.role_template_id IS NULL) AS company_candidates_without_role_template
FROM public.agent_lifecycle_profiles p
WHERE p.lifecycle_status='academy' AND p.company_id BETWEEN 1 AND 37;

SELECT company_id,count(*) AS candidate_seats
FROM public.agent_lifecycle_profiles
WHERE lifecycle_status='academy' AND company_id BETWEEN 1 AND 37
GROUP BY company_id
ORDER BY company_id;
