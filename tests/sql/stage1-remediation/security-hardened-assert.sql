\set ON_ERROR_STOP on

DO $$
DECLARE
  v_table text;
  v_role text;
  v_privilege text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'stage1_existing_acl_table',
    'stage1_postgres_before',
    'stage1_supabase_admin_before',
    'stage1_postgres_after',
    'stage1_supabase_admin_after'
  ] LOOP
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      FOREACH v_privilege IN ARRAY ARRAY['TRUNCATE', 'TRIGGER', 'REFERENCES', 'MAINTAIN'] LOOP
        IF has_table_privilege(v_role, format('public.%I', v_table), v_privilege) THEN
          RAISE EXCEPTION 'Hardened ACL still grants forbidden privilege: role %, table %, privilege %',
            v_role, v_table, v_privilege;
        END IF;
      END LOOP;

      FOREACH v_privilege IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] LOOP
        IF NOT has_table_privilege(v_role, format('public.%I', v_table), v_privilege) THEN
          RAISE EXCEPTION 'Hardening removed required DML privilege: role %, table %, privilege %',
            v_role, v_table, v_privilege;
        END IF;
      END LOOP;
    END LOOP;

    FOREACH v_privilege IN ARRAY ARRAY['TRUNCATE', 'TRIGGER', 'REFERENCES', 'MAINTAIN'] LOOP
      IF NOT has_table_privilege('service_role', format('public.%I', v_table), v_privilege) THEN
        RAISE EXCEPTION 'Hardening changed service_role privilege: table %, privilege %',
          v_table, v_privilege;
      END IF;
    END LOOP;
  END LOOP;
END $$;
