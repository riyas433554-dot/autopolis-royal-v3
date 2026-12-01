#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point to an isolated disposable PostgreSQL database}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MIGRATION_1="$ROOT/supabase/migrations/20261126001400_atomic_agent_claims.sql"
MIGRATION_2="$ROOT/supabase/migrations/20261129000100_fix_atomic_claim_missing_task.sql"

# This test owns a disposable database. Never point DATABASE_URL at production.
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
  status text,
  completed_at timestamptz,
  error text
);

insert into public.agents(id,status,current_task) values
  (201,'idle',null),(202,'idle',null);
insert into public.tasks(id,title,status,progress,attempts)
  values (100,'Concurrent claim proof','queued',0,0);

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

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c \
  "select public.claim_agent_task(100,201,'race-worker-a','lease-a',now())->>'claimed';" >"$tmp/a" &
pid_a=$!
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -c \
  "select public.claim_agent_task(100,202,'race-worker-b','lease-b',now())->>'claimed';" >"$tmp/b" &
pid_b=$!
wait "$pid_a"
wait "$pid_b"

wins="$(grep -hxc 'true' "$tmp/a" "$tmp/b" | awk '{sum += $1} END {print sum+0}')"
losses="$(grep -hxc 'false' "$tmp/a" "$tmp/b" | awk '{sum += $1} END {print sum+0}')"
[[ "$wins" == "1" && "$losses" == "1" ]] || {
  echo "FAIL: expected exactly one winner and one loser; got a=$(cat "$tmp/a") b=$(cat "$tmp/b")"
  exit 1
}

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
do $$
declare
  t public.tasks%rowtype;
  busy_count integer;
begin
  select * into t from public.tasks where id=100;
  if t.status <> 'running' or t.attempts <> 1 or t.claimed_agent_id not in (201,202)
     or t.lease_token not in ('lease-a','lease-b') then
    raise exception 'task claim invariant failed: %', row_to_json(t);
  end if;
  select count(*) into busy_count from public.agents
    where status='busy' and id=t.claimed_agent_id and current_task like 'Running task #100%';
  if busy_count <> 1 then
    raise exception 'winner agent state invariant failed; busy_count=%', busy_count;
  end if;
  if exists(select 1 from public.agents where id<>t.claimed_agent_id and status<>'idle') then
    raise exception 'losing agent was incorrectly marked busy';
  end if;
end;
$$;
SQL

echo "ATOMIC_CLAIM_RACE_PASS winner_count=$wins loser_count=$losses task_attempts=1"
