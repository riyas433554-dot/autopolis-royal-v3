#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point to the disposable PostgreSQL test database}"
MIGRATION="supabase/migrations/20261202000400_task_dependency_handoffs.sql"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE public.companies (id integer PRIMARY KEY);
CREATE TABLE public.agents (
  id integer PRIMARY KEY,
  status text NOT NULL DEFAULT 'idle',
  current_task text
);
CREATE TABLE public.tasks (
  id integer PRIMARY KEY,
  status text NOT NULL DEFAULT 'queued',
  progress integer NOT NULL DEFAULT 0,
  started_at timestamptz,
  completed_at timestamptz,
  error text,
  attempts integer NOT NULL DEFAULT 0,
  agent_name text,
  claimed_agent_id integer,
  lease_expires_at timestamptz,
  lease_token text,
  title text,
  company_id integer
);
CREATE TABLE public.agent_runs (
  task_id integer,
  status text,
  completed_at timestamptz,
  error text
);

-- Simulate the existing 5-argument claim function so replacement and ACL preservation
-- are tested against the current schema contract.
CREATE FUNCTION public.claim_agent_task(integer, integer, text, text, timestamptz)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$ SELECT jsonb_build_object('claimed', false, 'reason', 'stub') $$;
GRANT EXECUTE ON FUNCTION public.claim_agent_task(integer, integer, text, text, timestamptz) TO service_role;
SQL

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$MIGRATION"

# Function privileges must remain backend-only.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At <<'SQL' | grep -qx 't'
SELECT has_function_privilege('service_role',
  'public.claim_agent_task(integer,integer,text,text,timestamptz)', 'EXECUTE')
AND NOT has_function_privilege('anon',
  'public.claim_agent_task(integer,integer,text,text,timestamptz)', 'EXECUTE')
AND NOT has_function_privilege('authenticated',
  'public.claim_agent_task(integer,integer,text,text,timestamptz)', 'EXECUTE')
AND has_function_privilege('service_role',
  'public.link_task_dependency(integer,integer,jsonb)', 'EXECUTE')
AND NOT has_function_privilege('anon',
  'public.link_task_dependency(integer,integer,jsonb)', 'EXECUTE');
SQL

# Concurrent opposite edges must serialize: exactly one succeeds, the other sees a cycle.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO public.tasks(id, status, title) VALUES (1, 'queued', 'A'), (2, 'queued', 'B');
SQL
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.link_task_dependency(1,2,'[\"criterion\"]'::jsonb)" > /tmp/handoff-edge-a.out &
pid_a=$!
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.link_task_dependency(2,1,'[\"criterion\"]'::jsonb)" > /tmp/handoff-edge-b.out &
pid_b=$!
wait "$pid_a"
wait "$pid_b"
cat /tmp/handoff-edge-a.out /tmp/handoff-edge-b.out
if grep -q '"ok": true' /tmp/handoff-edge-a.out && grep -q '"code": "cycle"' /tmp/handoff-edge-b.out; then
  :
elif grep -q '"ok": true' /tmp/handoff-edge-b.out && grep -q '"code": "cycle"' /tmp/handoff-edge-a.out; then
  :
else
  echo "Concurrent dependency link did not produce exactly one success and one cycle rejection" >&2
  exit 1
fi
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT count(*) FROM public.task_dependencies" | grep -qx '1'

# Claim boundary must reject a queued producer/pending handoff, then allow claim only
# after producer completion and receiver acceptance.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO public.tasks(id, status, title, progress, attempts)
VALUES (10, 'queued', 'Producer', 0, 0), (11, 'queued', 'Consumer', 0, 0);
INSERT INTO public.agents(id, status, current_task) VALUES (10, 'idle', NULL);
SELECT public.link_task_dependency(11,10,'["deliverable accepted"]'::jsonb);
SQL
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.claim_agent_task(11,10,'test-agent','lease-abc',now())->>'claimed'" | grep -qx 'false'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
UPDATE public.tasks SET status='done' WHERE id=10;
UPDATE public.task_dependencies
SET handoff_status='accepted',
    artifact_uri='https://example.test/artifact.zip',
    artifact_sha256=repeat('a',64),
    artifact_version=1,
    spec_version='v1',
    submitted_at=now(),
    accepted_at=now(),
    accepted_by='test-reviewer'
WHERE task_id=11 AND depends_on_task_id=10;
SQL
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.claim_agent_task(11,10,'test-agent','lease-abc',now())->>'claimed'" | grep -qx 'true'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT status FROM public.tasks WHERE id=11" | grep -qx 'running'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT status FROM public.agents WHERE id=10" | grep -qx 'busy'

echo "Migration syntax, function ACL, concurrent cycle prevention, and claim gate passed."
