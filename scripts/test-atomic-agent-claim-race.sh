#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point to an isolated disposable PostgreSQL database}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MIGRATION_1="$ROOT/supabase/migrations/20261126001400_atomic_agent_claims.sql"
MIGRATION_2="$ROOT/supabase/migrations/20261126001500_agent_retry_claim.sql"
MIGRATION_3="$ROOT/supabase/migrations/20261126001600_agent_lease_tokens.sql"
MIGRATION_4="$ROOT/supabase/migrations/20261129000100_fix_atomic_claim_missing_task.sql"
MIGRATION_5="$ROOT/supabase/migrations/20261202000500_atomic_claim_run_ledger.sql"

# This script owns a disposable database. Never point DATABASE_URL at production.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
DO $role$ begin
  create role anon;
exception when duplicate_object then null;
end $role$;
DO $role$ begin
  create role authenticated;
exception when duplicate_object then null;
end $role$;
DO $role$ begin
  create role service_role;
exception when duplicate_object then null;
end $role$;

drop table if exists public.agent_runs cascade;
drop table if exists public.tasks cascade;
drop table if exists public.agents cascade;
drop function if exists public.sleep_on_claim() cascade;

create table public.agents (
  id integer primary key,
  status text not null,
  current_task text
);
create table public.tasks (
  id integer primary key,
  title text not null,
  status text not null,
  progress integer not null default 0,
  started_at timestamptz,
  completed_at timestamptz,
  error text,
  attempts integer not null default 0,
  agent_name text,
  claimed_agent_id integer,
  lease_expires_at timestamptz,
  lease_token text
);
create table public.agent_runs (
  id bigserial primary key,
  task_id integer not null,
  agent_id integer not null,
  lifecycle_profile_id bigint,
  provider text not null,
  model text not null,
  status text not null default 'running'
    check (status in ('running','succeeded','failed')),
  input_text text not null,
  output_text text,
  error text,
  started_at timestamptz not null default now(),
  completed_at timestamptz
);

create function public.sleep_on_claim() returns trigger
language plpgsql as $$
begin
  if old.status='queued' and new.status='running' then
    perform pg_sleep(1);
  end if;
  return new;
end;
$$;
create trigger task_claim_delay before update on public.tasks
for each row execute function public.sleep_on_claim();
SQL

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$MIGRATION_1"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$MIGRATION_2"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$MIGRATION_3"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$MIGRATION_4"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$MIGRATION_5"

# Only the ledger-atomic signature is left; direct public/anon/auth execution is denied.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At <<'SQL' | grep -qx 't'
SELECT has_function_privilege('service_role',
  'public.claim_agent_task(integer,integer,text,text,timestamptz,bigint,text,text,text,uuid)', 'EXECUTE')
AND NOT has_function_privilege('anon',
  'public.claim_agent_task(integer,integer,text,text,timestamptz,bigint,text,text,text,uuid)', 'EXECUTE')
AND NOT has_function_privilege('authenticated',
  'public.claim_agent_task(integer,integer,text,text,timestamptz,bigint,text,text,text,uuid)', 'EXECUTE')
AND to_regprocedure('public.claim_agent_task(integer,integer,text,text,timestamptz)') IS NULL
AND to_regprocedure('public.claim_agent_task(integer,integer,text,timestamptz)') IS NULL;
SQL

# 10 independent DB sessions race on one task.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
insert into public.tasks(id,title,status,progress,attempts)
values (100,'Ten-way concurrent claim','queued',0,0);
insert into public.agents(id,status,current_task)
select id,'idle',null from generate_series(201,210) as id;
SQL

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
pids=()
for n in $(seq 201 210); do
  run_key=$(printf '00000000-0000-4000-8000-%012d' "$n")
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c \
    "select public.claim_agent_task(100,$n,'race-worker-$n','lease-$n',now(),null::bigint,'test-provider','test-model','Ten-way race','$run_key')->>'claimed';" >"$tmp/race-$n" &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
wins="$(grep -hxc 'true' "$tmp"/race-* | awk '{sum += $1} END {print sum+0}')"
losses="$(grep -hxc 'false' "$tmp"/race-* | awk '{sum += $1} END {print sum+0}')"
[[ "$wins" == "1" && "$losses" == "9" ]] || {
  echo "FAIL: expected 1 winner/9 losers; got winners=$wins losers=$losses"
  exit 1
}
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
do $$
declare t public.tasks%rowtype; busy_count integer; ledger_count integer;
begin
  select * into t from public.tasks where id=100;
  if t.status <> 'running' or t.attempts <> 1 or t.claimed_agent_id not between 201 and 210
     or t.lease_token is null then
    raise exception 'task claim invariant failed: %', row_to_json(t);
  end if;
  select count(*) into busy_count from public.agents
    where status='busy' and id=t.claimed_agent_id and current_task like 'Running task #100%';
  if busy_count <> 1 then raise exception 'winner agent state invalid: %',busy_count; end if;
  if exists(select 1 from public.agents where id<>t.claimed_agent_id and status<>'idle') then
    raise exception 'a losing agent was marked busy';
  end if;
  select count(*) into ledger_count from public.agent_runs where task_id=100;
  if ledger_count <> 1 then raise exception 'expected one atomic run ledger row, got %',ledger_count; end if;
end;
$$;
SQL

# Same agent races across two queued tasks; only one task and ledger row may win.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
insert into public.tasks(id,title,status,progress,attempts)
values (110,'Same-agent task A','queued',0,0),(111,'Same-agent task B','queued',0,0);
insert into public.agents(id,status,current_task) values (211,'idle',null);
SQL
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c \
  "select public.claim_agent_task(110,211,'same-agent','lease-same-a',now(),null::bigint,'test-provider','test-model','Task A','00000000-0000-4000-8000-000000000211')->>'claimed';" >"$tmp/same-a" &
pid_a=$!
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c \
  "select public.claim_agent_task(111,211,'same-agent','lease-same-b',now(),null::bigint,'test-provider','test-model','Task B','00000000-0000-4000-8000-000000000212')->>'claimed';" >"$tmp/same-b" &
pid_b=$!
wait "$pid_a"
wait "$pid_b"
same_wins="$(grep -hxc 'true' "$tmp/same-a" "$tmp/same-b" | awk '{sum += $1} END {print sum+0}')"
[[ "$same_wins" == "1" ]] || { echo "FAIL: same-agent race had $same_wins winners"; exit 1; }
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c \
  "select count(*) from public.agent_runs where task_id in (110,111)" | grep -qx '1'

# Expired lease recovery must release task/agent and mark run failed (valid status).
winner_agent="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "select claimed_agent_id from public.tasks where id=100")"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "update public.tasks set lease_expires_at=now()-interval '1 minute' where id=100"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "select public.recover_stale_agent_tasks(now())" | grep -qx '1'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c \
  "select status||':'||coalesce(lease_token,'null')||':'||coalesce(claimed_agent_id::text,'null') from public.tasks where id=100" | grep -qx 'error:null:null'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c \
  "select status||':'||coalesce(current_task,'null') from public.agents where id=$winner_agent" | grep -qx 'idle:null'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c \
  "select status from public.agent_runs where task_id=100" | grep -qx 'failed'

# A duplicate run key fails after claim updates; PostgreSQL must roll the whole statement back.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
insert into public.tasks(id,title,status,progress,attempts) values (120,'Ledger rollback','queued',0,0);
insert into public.agents(id,status,current_task) values (220,'idle',null);
SQL
duplicate_run_key="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "select run_key from public.agent_runs where task_id=100 limit 1")"
set +e
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c \
  "select public.claim_agent_task(120,220,'ledger-agent','lease-ledger',now(),null::bigint,'test-provider','test-model','Ledger rollback','$duplicate_run_key')" >"$tmp/ledger-failure" 2>&1
ledger_rc=$?
set -e
[[ "$ledger_rc" -ne 0 ]] || { echo "FAIL: duplicate run_key unexpectedly succeeded"; exit 1; }
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "select status from public.tasks where id=120" | grep -qx 'queued'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "select status from public.agents where id=220" | grep -qx 'idle'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c "select count(*) from public.agent_runs where task_id=120" | grep -qx '0'

echo "ATOMIC_CLAIM_PHASE0_PASS 10way=1winner/9losers sameAgent=1winner leaseRecovery=pass ledgerRollback=pass"
