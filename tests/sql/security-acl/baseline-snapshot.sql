\set ON_ERROR_STOP on

CREATE SCHEMA IF NOT EXISTS stage1_test;

CREATE TABLE stage1_test.table_privileges_before AS
SELECT c.relname AS table_name,
       r.rolname AS role_name,
       p.privilege,
       has_table_privilege(r.rolname, format('%I.%I','public',c.relname), p.privilege) AS allowed
FROM pg_class c
JOIN pg_namespace n ON n.oid=c.relnamespace
CROSS JOIN (VALUES ('anon'),('authenticated'),('service_role')) r(rolname)
CROSS JOIN (VALUES
  ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),
  ('TRUNCATE'),('REFERENCES'),('TRIGGER'),('MAINTAIN')
) p(privilege)
WHERE n.nspname='public' AND c.relkind IN ('r','p')
  AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r.rolname);

CREATE TABLE stage1_test.sequence_privileges_before AS
SELECT s.relname AS sequence_name,
       r.rolname AS role_name,
       p.privilege,
       has_sequence_privilege(r.rolname, format('%I.%I','public',s.relname), p.privilege) AS allowed
FROM pg_class s
JOIN pg_namespace n ON n.oid=s.relnamespace
CROSS JOIN (VALUES ('anon'),('authenticated'),('service_role')) r(rolname)
CROSS JOIN (VALUES ('USAGE'),('SELECT'),('UPDATE')) p(privilege)
WHERE n.nspname='public' AND s.relkind='S'
  AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r.rolname);

CREATE TABLE stage1_test.table_security_before AS
SELECT c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       (SELECT count(*) FROM pg_policies p
        WHERE p.schemaname='public' AND p.tablename=c.relname) AS policy_count
FROM pg_class c
JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p');

