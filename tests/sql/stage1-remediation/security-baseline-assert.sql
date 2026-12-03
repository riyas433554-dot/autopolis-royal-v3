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
    'stage1_supabase_admin_before'
  ] LOOP
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      FOREACH v_privilege IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'] LOOP
        IF NOT has_table_privilege(v_role, format('public.%I', v_table), v_privilege) THEN
          RAISE EXCEPTION 'Fixture missing expected baseline grant: role %, table %, privilege %',
            v_role, v_table, v_privilege;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END $$;
