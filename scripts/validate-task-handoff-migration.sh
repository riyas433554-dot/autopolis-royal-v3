#!/usr/bin/env bash
set -euo pipefail
set -x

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
  company_id integer,
  youtube_account_id text,
  reference_url text
);
CREATE TABLE public.agent_runs (
  id bigserial PRIMARY KEY,
  task_id integer,
  agent_id integer,
  lifecycle_profile_id bigint,
  provider text,
  model text,
  status text CHECK (status IN ('running', 'succeeded', 'failed')),
  input_text text,
  output_text text,
  error text,
  started_at timestamptz,
  completed_at timestamptz
);

-- Simulate the existing 5-argument function from migration 016; the draft migration
-- must drop it so there is no dependency-gate or ledger-bypass overload.
CREATE FUNCTION public.claim_agent_task(integer, integer, text, text, timestamptz)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$ SELECT jsonb_build_object('claimed', false, 'reason', 'stub') $$;
GRANT EXECUTE ON FUNCTION public.claim_agent_task(integer, integer, text, text, timestamptz) TO service_role;
SQL

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$MIGRATION"

# The only claim signature is the ledger-atomic one, and execute is backend-only.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At <<'SQL' | grep -qx 't'
SELECT has_function_privilege('service_role',
  'public.claim_agent_task(integer,integer,text,text,timestamptz,bigint,text,text,text,uuid)', 'EXECUTE')
AND NOT has_function_privilege('anon',
  'public.claim_agent_task(integer,integer,text,text,timestamptz,bigint,text,text,text,uuid)', 'EXECUTE')
AND NOT has_function_privilege('authenticated',
  'public.claim_agent_task(integer,integer,text,text,timestamptz,bigint,text,text,text,uuid)', 'EXECUTE')
AND has_function_privilege('service_role',
  'public.link_task_dependency(integer,integer,jsonb)', 'EXECUTE')
AND NOT has_function_privilege('anon',
  'public.link_task_dependency(integer,integer,jsonb)', 'EXECUTE')
AND to_regprocedure('public.claim_agent_task(integer,integer,text,text,timestamptz)') IS NULL;
SQL

# Every SECURITY DEFINER function added or replaced by this migration pins a trusted search_path.
# Debug exact PostgreSQL function security settings before asserting them.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At <<'SQL'
SELECT p.proname || ':' || p.prosecdef::text || ':' || coalesce(array_to_string(p.proconfig, ','), 'NULL')
FROM pg_proc p
WHERE p.oid IN (
  'public.claim_agent_task(integer,integer,text,text,timestamptz,bigint,text,text,text,uuid)'::regprocedure,
  'public.recover_stale_agent_tasks(timestamptz)'::regprocedure,
  'public.requeue_task_and_invalidate_handoffs(integer,jsonb)'::regprocedure,
  'public.submit_task_handoff(bigint,integer,text,text,text,integer,text,jsonb,timestamptz)'::regprocedure,
  'public.accept_task_handoff(bigint,integer,timestamptz,text)'::regprocedure
)
ORDER BY p.proname;
SQL

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At <<'SQL' | grep -qx 't'
SELECT bool_and(p.prosecdef
  AND coalesce(array_to_string(p.proconfig, ','), '') LIKE '%search_path=pg_catalog%'
  AND coalesce(array_to_string(p.proconfig, ','), '') LIKE '%pg_temp%'
  AND coalesce(array_to_string(p.proconfig, ','), '') NOT LIKE '%public%')
FROM pg_proc p
WHERE p.oid IN (
  'public.claim_agent_task(integer,integer,text,text,timestamptz,bigint,text,text,text,uuid)'::regprocedure,
  'public.recover_stale_agent_tasks(timestamptz)'::regprocedure,
  'public.requeue_task_and_invalidate_handoffs(integer,jsonb)'::regprocedure,
  'public.submit_task_handoff(bigint,integer,text,text,text,integer,text,jsonb,timestamptz)'::regprocedure,
  'public.accept_task_handoff(bigint,integer,timestamptz,text)'::regprocedure
);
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
if grep -q '"ok": true' /tmp/handoff-edge-a.out && grep -q '"code": "cycle"' /tmp/handoff-edge-b.out; then
  :
elif grep -q '"ok": true' /tmp/handoff-edge-b.out && grep -q '"code": "cycle"' /tmp/handoff-edge-a.out; then
  :
else
  cat /tmp/handoff-edge-a.out /tmp/handoff-edge-b.out
  echo "Concurrent dependency link did not produce exactly one success and one cycle rejection" >&2
  exit 1
fi
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT count(*) FROM public.task_dependencies" | grep -qx '1'

# Dependency claim gate: blocked before producer completion + acceptance, then ledgered atomically.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO public.tasks(id, status, title, progress, attempts)
VALUES (10, 'queued', 'Producer', 0, 0), (11, 'queued', 'Consumer', 0, 0);
INSERT INTO public.agents(id, status, current_task) VALUES (10, 'idle', NULL);
SELECT public.link_task_dependency(11,10,'["deliverable accepted"]'::jsonb);
SQL
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.claim_agent_task(11,10,'test-agent','lease-abc',now(),NULL::bigint,'test-provider','test-model','Consumer task','00000000-0000-4000-8000-000000000011')->>'claimed'" | grep -qx 'false'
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
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.claim_agent_task(11,10,'test-agent','lease-abc',now(),NULL::bigint,'test-provider','test-model','Consumer task','00000000-0000-4000-8000-000000000011')->>'claimed'" | grep -qx 'true'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT status FROM public.tasks WHERE id=11" | grep -qx 'running'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT status FROM public.agents WHERE id=10" | grep -qx 'busy'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT count(*) FROM public.agent_runs WHERE task_id=11 AND run_key='00000000-0000-4000-8000-000000000011' AND status='running'" | grep -qx '1'

# Ten independent database sessions race to claim the same queued task: one winner only.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO public.tasks(id, status, title, progress, attempts) VALUES (20, 'queued', 'Race task', 0, 0);
INSERT INTO public.agents(id, status, current_task)
SELECT id, 'idle', NULL FROM generate_series(20,29) AS id;
SQL
pids=()
for n in $(seq 20 29); do
  run_key=$(printf '00000000-0000-4000-8000-%012d' "$n")
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.claim_agent_task(20,$n,'race-agent-$n','race-lease-$n',now(),NULL::bigint,'test-provider','test-model','Race task','$run_key')" > "/tmp/handoff-race-$n.out" &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
winners=$(grep -h '"claimed": true' /tmp/handoff-race-*.out | wc -l | tr -d ' ')
losers=$(grep -h '"claimed": false' /tmp/handoff-race-*.out | wc -l | tr -d ' ')
test "$winners" = '1'
test "$losers" = '9'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT count(*) FROM public.agent_runs WHERE task_id=20" | grep -qx '1'

# Same agent raced across two tasks: the conditional agent update allows one winner.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO public.tasks(id, status, title, progress, attempts)
VALUES (40, 'queued', 'Same-agent task A', 0, 0), (41, 'queued', 'Same-agent task B', 0, 0);
INSERT INTO public.agents(id, status, current_task) VALUES (40, 'idle', NULL);
SQL
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.claim_agent_task(40,40,'same-agent','same-lease-a',now(),NULL::bigint,'test-provider','test-model','Task A','00000000-0000-4000-8000-000000000040')" > /tmp/handoff-same-agent-a.out &
pid_a=$!
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.claim_agent_task(41,40,'same-agent','same-lease-b',now(),NULL::bigint,'test-provider','test-model','Task B','00000000-0000-4000-8000-000000000041')" > /tmp/handoff-same-agent-b.out &
pid_b=$!
wait "$pid_a"
wait "$pid_b"
same_agent_winners=$(grep -h '"claimed": true' /tmp/handoff-same-agent-*.out | wc -l | tr -d ' ')
test "$same_agent_winners" = '1'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT count(*) FROM public.agent_runs WHERE task_id IN (40,41)" | grep -qx '1'

# Lease expiry recovery clears task/agent lease and marks its ledger row failed.
race_agent_id=$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT claimed_agent_id FROM public.tasks WHERE id=20")
test -n "$race_agent_id"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
UPDATE public.tasks SET lease_expires_at=now()-interval '1 minute' WHERE id=20;
SQL
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.recover_stale_agent_tasks(now())" | grep -qx '1'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT status || ':' || coalesce(lease_token,'null') || ':' || coalesce(claimed_agent_id::text,'null') FROM public.tasks WHERE id=20" | grep -qx 'error:null:null'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT status || ':' || coalesce(current_task,'null') FROM public.agents WHERE id=$race_agent_id" | grep -qx 'idle:null'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT status FROM public.agent_runs WHERE task_id=20" | grep -qx 'failed'

# Duplicate run_key makes the ledger insert fail; task/agent updates must roll back.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO public.tasks(id, status, title, progress, attempts) VALUES (30, 'queued', 'Ledger rollback', 0, 0);
INSERT INTO public.agents(id, status, current_task) VALUES (30, 'idle', NULL);
SQL
set +e
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.claim_agent_task(30,30,'ledger-agent','ledger-lease',now(),NULL::bigint,'test-provider','test-model','Ledger rollback','00000000-0000-4000-8000-000000000020')" > /tmp/handoff-ledger-failure.out 2>&1
ledger_rc=$?
set -e
test "$ledger_rc" -ne 0
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT status FROM public.tasks WHERE id=30" | grep -qx 'queued'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT status FROM public.agents WHERE id=30" | grep -qx 'idle'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT count(*) FROM public.agent_runs WHERE task_id=30" | grep -qx '0'


# Requeue and recursive handoff invalidation are one transaction; rejected handoffs remain rejected.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO public.tasks(id, status, title, agent_name)
VALUES
  (60, 'done', 'Requeue producer', 'old-agent'),
  (61, 'queued', 'Downstream one', 'consumer-one'),
  (62, 'queued', 'Downstream two', 'consumer-two'),
  (63, 'queued', 'Rejected downstream', 'consumer-three');
SELECT public.link_task_dependency(61,60,'["artifact valid"]'::jsonb);
SELECT public.link_task_dependency(62,61,'["artifact valid"]'::jsonb);
SELECT public.link_task_dependency(63,60,'["artifact valid"]'::jsonb);
UPDATE public.task_dependencies
SET handoff_status='accepted',
    artifact_uri='https://example.test/artifact.zip',
    artifact_sha256=repeat('b',64),
    artifact_version=1,
    spec_version='v1',
    submitted_at=now(),
    accepted_at=now(),
    accepted_by='test-reviewer'
WHERE task_id IN (61,62);
UPDATE public.task_dependencies
SET handoff_status='rejected', rejection_reason='review declined'
WHERE task_id=63;
SQL
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.requeue_task_and_invalidate_handoffs(60,'{\"agent_name\":\"requeued-agent\",\"youtube_account_id\":\"channel-x\",\"reference_url\":null}'::jsonb)->>'status'" | grep -qx 'queued'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT status || ':' || agent_name || ':' || youtube_account_id || ':' || coalesce(reference_url,'null') FROM public.tasks WHERE id=60" | grep -qx 'queued:requeued-agent:channel-x:null'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT string_agg(handoff_status,',' ORDER BY task_id) FROM public.task_dependencies WHERE task_id IN (61,62,63)" | grep -qx 'stale,stale,rejected'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT has_function_privilege('service_role','public.requeue_task_and_invalidate_handoffs(integer,jsonb)','EXECUTE') AND NOT has_function_privilege('anon','public.requeue_task_and_invalidate_handoffs(integer,jsonb)','EXECUTE') AND NOT has_function_privilege('authenticated','public.requeue_task_and_invalidate_handoffs(integer,jsonb)','EXECUTE')" | grep -qx 't'

# Submission and acceptance serialize with producer requeue and re-check the producer while locked.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.submit_task_handoff((SELECT id FROM public.task_dependencies WHERE task_id=61),60,'stale','https://example.test/new-artifact.zip',repeat('c',64),2,'v2','{\"checks\":[\"sha verified\"]}'::jsonb,now())->>'code'" | grep -qx 'producer_not_done'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "UPDATE public.tasks SET status='done' WHERE id=60"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.submit_task_handoff((SELECT id FROM public.task_dependencies WHERE task_id=61),60,'stale','https://example.test/new-artifact.zip',repeat('c',64),2,'v2','{\"checks\":[\"sha verified\"]}'::jsonb,now())->>'ok'" | grep -qx 'true'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.accept_task_handoff((SELECT id FROM public.task_dependencies WHERE task_id=61),60,now(),'test-receiver')->>'ok'" | grep -qx 'true'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT public.requeue_task_and_invalidate_handoffs(60,'{}'::jsonb)->>'status'" | grep -qx 'queued'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT handoff_status FROM public.task_dependencies WHERE task_id=61" | grep -qx 'stale'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "SELECT has_function_privilege('service_role','public.submit_task_handoff(bigint,integer,text,text,text,integer,text,jsonb,timestamp with time zone)','EXECUTE') AND NOT has_function_privilege('anon','public.submit_task_handoff(bigint,integer,text,text,text,integer,text,jsonb,timestamp with time zone)','EXECUTE') AND has_function_privilege('service_role','public.accept_task_handoff(bigint,integer,timestamp with time zone,text)','EXECUTE') AND NOT has_function_privilege('authenticated','public.accept_task_handoff(bigint,integer,timestamp with time zone,text)','EXECUTE')" | grep -qx 't'

echo "Migration syntax, ACL, dependency gate, atomic requeue/invalidation, locked handoff submit/accept, 10-way atomic claim race, same-agent race, lease recovery, and transactional run ledger passed."
