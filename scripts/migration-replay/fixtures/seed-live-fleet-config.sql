-- Reconstructed snapshot of the observed live fleet-capacity setting.
-- The applied migration seeds 100/15/8. Production currently records 650/15/8
-- with updated_at 2026-11-29 07:29:57.840725+00. The original update command
-- was not found; this test-only fixture reproduces the observed row state.
-- Never run against production.

BEGIN;

DO $$
DECLARE
  v_count integer;
BEGIN
  SELECT count(*) INTO v_count
  FROM public.agent_fleet_config
  WHERE id = 1
    AND target_capacity = 100
    AND reserve_floor_percent = 15
    AND max_parallel_jobs = 8;

  IF v_count <> 1 THEN
    RAISE EXCEPTION
      'fleet config snapshot precondition failed: expected exactly migration default 100/15/8';
  END IF;
END
$$;

UPDATE public.agent_fleet_config
SET target_capacity = 650,
    reserve_floor_percent = 15,
    max_parallel_jobs = 8,
    updated_at = '2026-11-29 07:29:57.840725+00'::timestamptz
WHERE id = 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.agent_fleet_config
    WHERE id = 1
      AND target_capacity = 650
      AND reserve_floor_percent = 15
      AND max_parallel_jobs = 8
      AND updated_at = '2026-11-29 07:29:57.840725+00'::timestamptz
  ) THEN
    RAISE EXCEPTION 'fleet config snapshot did not reproduce observed live row';
  END IF;
END
$$;

COMMIT;
