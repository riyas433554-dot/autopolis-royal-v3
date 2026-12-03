\set ON_ERROR_STOP on

DO $$
DECLARE
  v_missing integer;
  v_correct integer;
  v_other_field_changes integer;
  v_updated integer;
BEGIN
  SELECT count(*) INTO v_missing
  FROM public.stage1_lifecycle_profiles
  WHERE lifecycle_status = 'company'
    AND assigned_building_slug IS NULL;

  IF v_missing <> 0 THEN
    RAISE EXCEPTION 'Company lifecycle profiles still have missing assigned_building_slug: %', v_missing;
  END IF;

  SELECT count(*) INTO v_correct
  FROM public.stage1_lifecycle_profiles p
  JOIN public.stage1_companies c ON c.id = p.company_id
  JOIN public.stage1_role_templates rt ON rt.id = p.role_template_id
  WHERE p.id BETWEEN 73 AND 89
    AND p.assigned_building_slug = c.building_slug
    AND c.building_slug = rt.default_building_slug;

  IF v_correct <> 17 THEN
    RAISE EXCEPTION 'Expected 17 exact building matches after repair, got %', v_correct;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.stage1_lifecycle_profiles
    WHERE id = 90 AND lifecycle_status = 'academy'
      AND assigned_building_slug = 'agent-academy'
      AND company_id IS NULL AND role_template_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Academy control profile was changed';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.stage1_lifecycle_profiles
    WHERE id = 91 AND lifecycle_status = 'company'
      AND assigned_building_slug = 'manual-location'
  ) THEN
    RAISE EXCEPTION 'Pre-existing non-null building assignment was changed';
  END IF;

  SELECT count(*) INTO v_other_field_changes
  FROM public.stage1_lifecycle_profiles p
  JOIN public.stage1_profiles_before b ON b.id = p.id
  WHERE (to_jsonb(p) - 'assigned_building_slug')
        IS DISTINCT FROM
        (to_jsonb(b) - 'assigned_building_slug');

  IF v_other_field_changes <> 0 THEN
    RAISE EXCEPTION 'Repair changed non-building profile fields on % rows', v_other_field_changes;
  END IF;

  SELECT updated_count INTO v_updated
  FROM public.stage1_repair_audit;

  IF v_updated IS DISTINCT FROM 17 THEN
    RAISE EXCEPTION 'Expected repair audit count 17, got %', v_updated;
  END IF;
END $$;
