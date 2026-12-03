\set ON_ERROR_STOP on

DO $$
DECLARE
  v_rows integer;
  v_profiles integer;
  v_agents integer;
  v_companies integer;
  v_templates integer;
  v_mismatches integer;
  v_updated integer;
BEGIN
  SELECT count(*),
         count(DISTINCT p.id),
         count(DISTINCT p.agent_id),
         count(DISTINCT p.company_id),
         count(DISTINCT p.role_template_id),
         count(*) FILTER (WHERE c.building_slug IS DISTINCT FROM rt.default_building_slug)
  INTO v_rows, v_profiles, v_agents, v_companies, v_templates, v_mismatches
  FROM public.stage1_lifecycle_profiles p
  JOIN public.stage1_agents a ON a.id = p.agent_id
  JOIN public.stage1_companies c ON c.id = p.company_id
  JOIN public.stage1_role_templates rt ON rt.id = p.role_template_id
  WHERE p.lifecycle_status = 'company'
    AND p.assigned_building_slug IS NULL;

  IF v_rows <> 17
     OR v_profiles <> v_rows
     OR v_agents <> v_rows
     OR v_companies <> v_rows
     OR v_templates <> v_rows
     OR v_mismatches <> 0 THEN
    RAISE EXCEPTION
      'Repair preflight failed: rows %, profiles %, agents %, companies %, templates %, mismatches %',
      v_rows, v_profiles, v_agents, v_companies, v_templates, v_mismatches;
  END IF;

  UPDATE public.stage1_lifecycle_profiles p
  SET assigned_building_slug = c.building_slug
  FROM public.stage1_companies c, public.stage1_role_templates rt
  WHERE p.company_id = c.id
    AND p.role_template_id = rt.id
    AND p.lifecycle_status = 'company'
    AND p.assigned_building_slug IS NULL
    AND c.building_slug = rt.default_building_slug;

  GET DIAGNOSTICS v_updated = ROW_COUNT;

  INSERT INTO public.stage1_repair_audit(updated_count)
  VALUES (v_updated);

  IF v_updated <> 17 THEN
    RAISE EXCEPTION 'Expected exactly 17 profile updates, got %', v_updated;
  END IF;
END $$;
