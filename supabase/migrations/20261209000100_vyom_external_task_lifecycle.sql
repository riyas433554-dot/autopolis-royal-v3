-- Direct external Vyom lifecycle. No Autopolis agent or Construction identity is created.
create schema if not exists autopolis_private;

alter table public.tasks
  add column if not exists vyom_source_revision uuid,
  add column if not exists vyom_claimed_revision uuid,
  add column if not exists vyom_previous_assigned_agent_id integer;

update public.tasks
set vyom_source_revision = gen_random_uuid()
where vyom_source_revision is null;

alter table public.tasks
  alter column vyom_source_revision set default gen_random_uuid(),
  alter column vyom_source_revision set not null;

create or replace function autopolis_private.bump_vyom_task_source_revision()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, autopolis_private
as $vyom$
begin
  if (new.title, new.description, new.company_id, new.team_id,
      new.deliverable_type, new.priority, new.parent_task_id, new.building_slug,
      new.youtube_account_id, new.reference_url)
     is distinct from
     (old.title, old.description, old.company_id, old.team_id,
      old.deliverable_type, old.priority, old.parent_task_id, old.building_slug,
      old.youtube_account_id, old.reference_url) then
    new.vyom_source_revision := gen_random_uuid();

    if old.status = 'running'
       and old.agent_name = 'Vyom'
       and old.claimed_agent_id is null
       and new.status = 'running'
       and old.vyom_claimed_revision is not null then
      new.status := 'queued';
      new.progress := 0;
      new.started_at := null;
      new.completed_at := null;
      new.error := 'Source task changed during Vyom execution; requeued for a fresh revision.';
      new.lease_expires_at := null;
      new.lease_token := null;
      new.vyom_claimed_revision := null;
    end if;
  elsif new.assigned_agent_id is distinct from old.assigned_agent_id
        and old.status = 'running' and old.agent_name = 'Vyom'
        and old.claimed_agent_id is null and new.status = 'running' then
    new.status := 'queued';
    new.progress := 0;
    new.started_at := null;
    new.completed_at := null;
    new.error := 'Task assignment changed during Vyom execution; requeued for a fresh claim.';
    new.lease_expires_at := null;
    new.lease_token := null;
    new.vyom_claimed_revision := null;
  end if;
  return new;
end
$vyom$;

drop trigger if exists tasks_vyom_source_revision on public.tasks;
create trigger tasks_vyom_source_revision
before update of title, description, company_id, team_id, assigned_agent_id,
  deliverable_type, priority, parent_task_id, building_slug, youtube_account_id, reference_url
on public.tasks
for each row execute function autopolis_private.bump_vyom_task_source_revision();

revoke all on function autopolis_private.bump_vyom_task_source_revision() from public, anon, authenticated;

create table if not exists autopolis_private.vyom_task_verifications (
  verification_id uuid primary key default gen_random_uuid(),
  task_id integer not null references public.tasks(id) on delete cascade,
  lease_token text not null,
  status text not null check (status in ('verified','rejected')),
  evidence jsonb not null,
  created_at timestamptz not null default now()
);
alter table autopolis_private.vyom_task_verifications enable row level security;
revoke all on table autopolis_private.vyom_task_verifications from public, anon, authenticated;
grant select, insert on table autopolis_private.vyom_task_verifications to service_role;

create index if not exists tasks_vyom_lease_idx on public.tasks(lease_expires_at)
  where status='running' and agent_name='Vyom' and lease_token is not null;

drop function if exists public.claim_vyom_task(integer,text,timestamptz,timestamptz);
create or replace function public.claim_vyom_task(
  p_task_id integer, p_lease_token text, p_source_revision uuid, p_now timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare t public.tasks%rowtype;
begin
  if p_task_id is null or p_task_id <= 0 or
     p_lease_token !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' or
     p_source_revision is null then
    raise exception 'Invalid Vyom task claim';
  end if;

  select * into t from public.tasks where id = p_task_id for update;
  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'task_not_found');
  end if;

  if t.status = 'running' and t.agent_name = 'Vyom' and t.claimed_agent_id is null
     and t.lease_token = p_lease_token and t.lease_expires_at > p_now
     and t.vyom_source_revision = p_source_revision
     and t.vyom_claimed_revision = p_source_revision then
    return jsonb_build_object('claimed', true, 'task', to_jsonb(t), 'duplicate', true);
  end if;

  if coalesce(t.attempts, 0) >= 5
     or t.status not in ('queued', 'error')
     or (t.status = 'queued' and t.assigned_agent_id is not null)
     or (t.status = 'error' and t.assigned_agent_id is not null and not exists (
       select 1 from public.agents a
       where a.id = t.assigned_agent_id and lower(a.status) in ('idle', 'error')
     ))
     or coalesce(t.error, '') ilike '%superseded%'
     or t.company_id is not distinct from 16
     or t.team_id is not distinct from '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9'::uuid
     or t.vyom_source_revision <> p_source_revision then
    return jsonb_build_object('claimed', false, 'reason', 'task_not_eligible_or_revision_changed');
  end if;

  update public.tasks set
    status = 'running',
    progress = 10,
    started_at = p_now,
    completed_at = null,
    error = null,
    result = null,
    attempts = coalesce(attempts, 0) + 1,
    agent_name = 'Vyom',
    vyom_previous_assigned_agent_id = coalesce(vyom_previous_assigned_agent_id, assigned_agent_id),
    assigned_agent_id = null,
    claimed_agent_id = null,
    lease_expires_at = p_now + interval '10 minutes',
    lease_token = p_lease_token,
    vyom_claimed_revision = p_source_revision
  where id = p_task_id
  returning * into t;

  return jsonb_build_object('claimed', true, 'task', to_jsonb(t), 'duplicate', false);
end
$$;

create or replace function public.heartbeat_vyom_task(
  p_task_id integer, p_lease_token text, p_progress integer, p_now timestamptz
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.tasks set
    lease_expires_at = p_now + interval '10 minutes',
    progress = greatest(progress, least(90, greatest(10, coalesce(p_progress, 10))))
  where id = p_task_id and status = 'running' and agent_name = 'Vyom'
    and claimed_agent_id is null and lease_token = p_lease_token
    and lease_expires_at > p_now
    and vyom_claimed_revision = vyom_source_revision;
  return found;
end
$$;

create or replace function public.release_vyom_task(
  p_task_id integer, p_lease_token text, p_reason text, p_now timestamptz
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.tasks set
    status = case when coalesce(attempts, 0) < 5 then 'queued' else 'error' end,
    progress = 0,
    started_at = null,
    completed_at = case when coalesce(attempts, 0) < 5 then null else p_now end,
    claimed_agent_id = null,
    assigned_agent_id = null,
    lease_expires_at = null,
    lease_token = null,
    vyom_claimed_revision = null,
    agent_name = 'Vyom',
    error = case when coalesce(attempts, 0) < 5
      then left(coalesce(p_reason, 'Vyom released task'), 500)
      else left('Vyom reached the five-attempt safety limit. Owner review required. Last error: ' || coalesce(p_reason, 'execution failed'), 500) end
  where id = p_task_id and status = 'running' and agent_name = 'Vyom'
    and claimed_agent_id is null and lease_token = p_lease_token
    and lease_expires_at > p_now
    and vyom_claimed_revision = vyom_source_revision;
  return found;
end
$$;

create or replace function public.fail_vyom_task(
  p_task_id integer, p_lease_token text, p_reason text, p_now timestamptz
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.tasks set
    status = 'error',
    progress = 0,
    completed_at = p_now,
    claimed_agent_id = null,
    lease_expires_at = null,
    lease_token = null,
    vyom_claimed_revision = null,
    agent_name = 'Vyom',
    error = left(coalesce(p_reason, 'Vyom execution failed'), 500)
  where id = p_task_id and status = 'running' and agent_name = 'Vyom'
    and claimed_agent_id is null and lease_token = p_lease_token
    and lease_expires_at > p_now
    and vyom_claimed_revision = vyom_source_revision;
  return found;
end
$$;

create or replace function public.record_vyom_task_verification(
  p_task_id integer, p_lease_token text, p_evidence jsonb, p_now timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, autopolis_private
as $$
declare n integer; bad integer; state text; vid uuid;
begin
  if jsonb_typeof(p_evidence) <> 'object' or jsonb_typeof(p_evidence->'checks') <> 'array' then
    raise exception 'Verification evidence must contain a checks array';
  end if;

  if not exists (
    select 1 from public.tasks t
    where t.id = p_task_id and t.status = 'running' and t.agent_name = 'Vyom'
      and t.claimed_agent_id is null and t.lease_token = p_lease_token
      and t.lease_expires_at > p_now
      and t.vyom_claimed_revision = t.vyom_source_revision
  ) then
    raise exception 'Vyom task lease is no longer active or source revision changed';
  end if;

  select count(*) into n from jsonb_array_elements(p_evidence->'checks');
  select count(*) into bad
    from jsonb_array_elements(p_evidence->'checks') item
    where item->>'passed' is distinct from 'true';

  state := case when p_evidence->>'passed' = 'true' and n > 0 and bad = 0
    then 'verified' else 'rejected' end;

  insert into autopolis_private.vyom_task_verifications(task_id, lease_token, status, evidence, created_at)
    values(p_task_id, p_lease_token, state, p_evidence, p_now)
    returning verification_id into vid;

  return jsonb_build_object('verification_id', vid, 'status', state, 'checks', n, 'failed_checks', bad);
end
$$;

create or replace function public.complete_vyom_task(
  p_task_id integer, p_lease_token text, p_verification_id uuid, p_result text, p_now timestamptz
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, autopolis_private
as $$
begin
  if not exists (
    select 1 from autopolis_private.vyom_task_verifications v
    where v.verification_id = p_verification_id and v.task_id = p_task_id
      and v.lease_token = p_lease_token and v.status = 'verified'
  ) then
    return false;
  end if;

  if exists (select 1 from public.tasks t where t.id = p_task_id and t.status = 'done') then
    return true;
  end if;

  update public.tasks set
    status = 'done',
    progress = 100,
    completed_at = p_now,
    result = left(coalesce(p_result, 'Completed by Vyom with verified evidence'), 5000),
    error = null,
    claimed_agent_id = null,
    lease_expires_at = null,
    lease_token = null,
    vyom_claimed_revision = null,
    agent_name = 'Vyom'
  where id = p_task_id and status = 'running' and agent_name = 'Vyom'
    and claimed_agent_id is null and lease_token = p_lease_token
    and lease_expires_at > p_now
    and vyom_claimed_revision = vyom_source_revision;
  return found;
end
$$;

create or replace function public.recover_stale_vyom_tasks(p_now timestamptz)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare n integer;
begin
  update public.tasks set
    status = case when coalesce(attempts, 0) < 5 then 'queued' else 'error' end,
    progress = 0,
    started_at = null,
    completed_at = case when coalesce(attempts, 0) < 5 then null else p_now end,
    error = case when coalesce(attempts, 0) < 5
      then 'Previous Vyom lease expired; retry will reconcile existing artifacts and draft PR.'
      else 'Vyom lease expired after five attempts. Owner review is required before retry.' end,
    claimed_agent_id = null,
    lease_expires_at = null,
    lease_token = null,
    vyom_claimed_revision = null
  where status = 'running' and agent_name = 'Vyom' and claimed_agent_id is null
    and vyom_claimed_revision is not null
    and lease_expires_at is not null and lease_expires_at < p_now;

  get diagnostics n = row_count;
  return n;
end
$$;

revoke all on function public.claim_vyom_task(integer, text, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.heartbeat_vyom_task(integer, text, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.release_vyom_task(integer, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.fail_vyom_task(integer, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.record_vyom_task_verification(integer, text, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.complete_vyom_task(integer, text, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.recover_stale_vyom_tasks(timestamptz) from public, anon, authenticated;

grant execute on function public.claim_vyom_task(integer, text, uuid, timestamptz) to service_role;
grant execute on function public.heartbeat_vyom_task(integer, text, integer, timestamptz) to service_role;
grant execute on function public.release_vyom_task(integer, text, text, timestamptz) to service_role;
grant execute on function public.fail_vyom_task(integer, text, text, timestamptz) to service_role;
grant execute on function public.record_vyom_task_verification(integer, text, jsonb, timestamptz) to service_role;
grant execute on function public.complete_vyom_task(integer, text, uuid, text, timestamptz) to service_role;
grant execute on function public.recover_stale_vyom_tasks(timestamptz) to service_role;
