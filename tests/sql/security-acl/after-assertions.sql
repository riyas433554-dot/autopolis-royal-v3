\set ON_ERROR_STOP on

DO $$
DECLARE
  v_count integer;
BEGIN
  SELECT count(*) INTO v_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid=c.relnamespace
  CROSS JOIN (VALUES ('anon'),('authenticated')) r(role_name)
  CROSS JOIN (VALUES ('TRUNCATE'),('TRIGGER'),('REFERENCES'),('MAINTAIN')) p(privilege)
  WHERE n.nspname='public' AND c.relkind IN ('r','p')
    AND has_table_privilege(r.role_name, format('%I.%I','public',c.relname), p.privilege);
  IF v_count <> 0 THEN RAISE EXCEPTION 'restricted table grants remain after ACL remediation: %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM stage1_test.table_privileges_before b
  WHERE b.role_name IN ('anon','authenticated')
    AND b.privilege IN ('SELECT','INSERT','UPDATE','DELETE')
    AND b.allowed IS DISTINCT FROM has_table_privilege(
      b.role_name,format('%I.%I','public',b.table_name),b.privilege
    );
  IF v_count <> 0 THEN RAISE EXCEPTION 'existing anon/authenticated DML privileges changed: %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM stage1_test.table_privileges_before b
  WHERE b.role_name='service_role'
    AND b.allowed IS DISTINCT FROM has_table_privilege(
      b.role_name,format('%I.%I','public',b.table_name),b.privilege
    );
  IF v_count <> 0 THEN RAISE EXCEPTION 'existing service_role table privileges changed: %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM stage1_test.sequence_privileges_before b
  WHERE b.allowed IS DISTINCT FROM has_sequence_privilege(
    b.role_name,format('%I.%I','public',b.sequence_name),b.privilege
  );
  IF v_count <> 0 THEN RAISE EXCEPTION 'sequence privileges changed: %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM stage1_test.table_security_before b
  JOIN pg_class c ON c.relname=b.table_name
  JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public'
  WHERE c.relrowsecurity IS DISTINCT FROM b.rls_enabled
     OR (SELECT count(*) FROM pg_policies p
         WHERE p.schemaname='public' AND p.tablename=b.table_name) <> b.policy_count;
  IF v_count <> 0 THEN RAISE EXCEPTION 'RLS/policy state changed on existing public tables: %',v_count; END IF;

  SELECT count(*) INTO v_count
  FROM stage1_test.table_security_before b
  WHERE NOT b.rls_enabled;
  IF v_count <> 0 THEN RAISE EXCEPTION 'baseline public tables without RLS: %',v_count; END IF;

  IF (SELECT sum(policy_count) FROM stage1_test.table_security_before) <> 0 THEN
    RAISE EXCEPTION 'baseline public policies unexpectedly non-zero';
  END IF;

  IF NOT has_table_privilege('anon','public.stage1_acl_postgres_after','SELECT')
     OR NOT has_table_privilege('authenticated','public.stage1_acl_postgres_after','SELECT')
     OR NOT has_table_privilege('anon','public.stage1_acl_supabase_admin_after','SELECT')
     OR NOT has_table_privilege('authenticated','public.stage1_acl_supabase_admin_after','SELECT') THEN
    RAISE EXCEPTION 'default ACL revokes unexpectedly removed SELECT from future tables';
  END IF;

  IF NOT has_table_privilege('anon','public.stage1_acl_postgres_after','INSERT')
     OR NOT has_table_privilege('authenticated','public.stage1_acl_postgres_after','INSERT')
     OR NOT has_table_privilege('anon','public.stage1_acl_supabase_admin_after','INSERT')
     OR NOT has_table_privilege('authenticated','public.stage1_acl_supabase_admin_after','INSERT')
     OR NOT has_table_privilege('anon','public.stage1_acl_postgres_after','UPDATE')
     OR NOT has_table_privilege('authenticated','public.stage1_acl_postgres_after','UPDATE')
     OR NOT has_table_privilege('anon','public.stage1_acl_supabase_admin_after','UPDATE')
     OR NOT has_table_privilege('authenticated','public.stage1_acl_supabase_admin_after','UPDATE')
     OR NOT has_table_privilege('anon','public.stage1_acl_postgres_after','DELETE')
     OR NOT has_table_privilege('authenticated','public.stage1_acl_postgres_after','DELETE')
     OR NOT has_table_privilege('anon','public.stage1_acl_supabase_admin_after','DELETE')
     OR NOT has_table_privilege('authenticated','public.stage1_acl_supabase_admin_after','DELETE') THEN
    RAISE EXCEPTION 'default ACL revokes unexpectedly removed INSERT/UPDATE/DELETE from future tables';
  END IF;

  IF has_table_privilege('anon','public.stage1_acl_postgres_after','TRUNCATE')
     OR has_table_privilege('authenticated','public.stage1_acl_postgres_after','TRUNCATE')
     OR has_table_privilege('anon','public.stage1_acl_supabase_admin_after','TRUNCATE')
     OR has_table_privilege('authenticated','public.stage1_acl_supabase_admin_after','TRUNCATE') THEN
    RAISE EXCEPTION 'future tables still grant TRUNCATE';
  END IF;

  IF has_table_privilege('anon','public.stage1_acl_postgres_after','TRIGGER')
     OR has_table_privilege('authenticated','public.stage1_acl_postgres_after','TRIGGER')
     OR has_table_privilege('anon','public.stage1_acl_supabase_admin_after','TRIGGER')
     OR has_table_privilege('authenticated','public.stage1_acl_supabase_admin_after','TRIGGER') THEN
    RAISE EXCEPTION 'future tables still grant TRIGGER';
  END IF;

  IF has_table_privilege('anon','public.stage1_acl_postgres_after','REFERENCES')
     OR has_table_privilege('authenticated','public.stage1_acl_postgres_after','REFERENCES')
     OR has_table_privilege('anon','public.stage1_acl_supabase_admin_after','REFERENCES')
     OR has_table_privilege('authenticated','public.stage1_acl_supabase_admin_after','REFERENCES') THEN
    RAISE EXCEPTION 'future tables still grant REFERENCES';
  END IF;

  IF has_table_privilege('anon','public.stage1_acl_postgres_after','MAINTAIN')
     OR has_table_privilege('authenticated','public.stage1_acl_postgres_after','MAINTAIN')
     OR has_table_privilege('anon','public.stage1_acl_supabase_admin_after','MAINTAIN')
     OR has_table_privilege('authenticated','public.stage1_acl_supabase_admin_after','MAINTAIN') THEN
    RAISE EXCEPTION 'future tables still grant MAINTAIN';
  END IF;
END
$$;

SELECT
  (SELECT count(*) FROM stage1_test.table_security_before) AS original_public_tables,
  (SELECT count(*) FROM stage1_test.table_security_before WHERE rls_enabled) AS original_rls_enabled,
  (SELECT sum(policy_count) FROM stage1_test.table_security_before) AS original_policies,
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname IN ('stage1_acl_postgres_after','stage1_acl_supabase_admin_after')) AS future_tables;
