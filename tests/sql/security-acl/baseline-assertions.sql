\set ON_ERROR_STOP on

DO $$
DECLARE
  v_tables integer;
  v_rls integer;
  v_policies integer;
  v_exposed integer;
BEGIN
  SELECT count(*) INTO v_tables FROM stage1_test.table_security_before;
  IF v_tables <> 32 THEN RAISE EXCEPTION 'baseline public tables: expected 32, got %',v_tables; END IF;

  SELECT count(*) INTO v_rls FROM stage1_test.table_security_before WHERE rls_enabled;
  IF v_rls <> 32 THEN RAISE EXCEPTION 'baseline RLS-enabled tables: expected 32, got %',v_rls; END IF;

  SELECT sum(policy_count)::integer INTO v_policies FROM stage1_test.table_security_before;
  IF v_policies <> 0 THEN RAISE EXCEPTION 'baseline public policies: expected 0, got %',v_policies; END IF;

  SELECT count(DISTINCT table_name) INTO v_exposed
  FROM stage1_test.table_privileges_before
  WHERE role_name IN ('anon','authenticated')
    AND privilege IN ('TRUNCATE','TRIGGER','REFERENCES','MAINTAIN')
    AND allowed;
  IF v_exposed <= 0 THEN RAISE EXCEPTION 'baseline fixture did not reproduce broad public ACL exposure'; END IF;
END
$$;

SELECT count(DISTINCT table_name) AS tables_with_restricted_grants_before
FROM stage1_test.table_privileges_before
WHERE role_name IN ('anon','authenticated')
  AND privilege IN ('TRUNCATE','TRIGGER','REFERENCES','MAINTAIN')
  AND allowed;
