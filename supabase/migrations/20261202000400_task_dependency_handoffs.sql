-- Company handoff dependencies: additive draft migration.
-- Apply only after review/approval; this file has NOT been run against Supabase.
create table if not exists public.task_dependencies (
  id bigserial primary key,
  task_id integer not null references public.tasks(id) on delete cascade,
  depends_on_task_id integer not null references public.tasks(id) on delete cascade,
  handoff_status text not null default 'pending'
    check (handoff_status in ('pending', 'submitted', 'accepted', 'rejected', 'stale')),
  artifact_uri text,
  artifact_sha256 text,
  artifact_version integer,
  spec_version text,
  acceptance_criteria jsonb not null default '[]'::jsonb,
  qc_evidence jsonb not null default '{}'::jsonb,
  submitted_at timestamptz,
  accepted_at timestamptz,
  accepted_by text,
  rejection_reason text,
  created_at timestamptz not null default now(),
  check (task_id <> depends_on_task_id),
  check (artifact_version is null or artifact_version > 0),
  check (jsonb_typeof(acceptance_criteria) = 'array'),
  check (jsonb_typeof(qc_evidence) = 'object'),
  check (
    handoff_status not in ('submitted', 'accepted')
    or (
      artifact_uri ~ '^https://[^[:space:]]+$'
      and artifact_sha256 ~ '^[a-fA-F0-9]{64}$'
      and artifact_version is not null
      and coalesce(length(trim(spec_version)), 0) > 0
      and submitted_at is not null
    )
  ),
  check (
    handoff_status <> 'accepted'
    or (
      accepted_at is not null
      and coalesce(length(trim(accepted_by)), 0) > 0
    )
  ),
  unique (task_id, depends_on_task_id)
);

create index if not exists task_dependencies_downstream_idx
  on public.task_dependencies(task_id, handoff_status);
create index if not exists task_dependencies_upstream_idx
  on public.task_dependencies(depends_on_task_id);

alter table public.task_dependencies enable row level security;
revoke all on public.task_dependencies from public, anon, authenticated;
grant select, insert, update, delete on public.task_dependencies to service_role;
grant usage, select on sequence public.task_dependencies_id_seq to service_role;

-- Authenticated company reviewers: receiver acceptance and QC evidence are tied to Supabase Auth users.
create table if not exists public.company_handoff_reviewers (
  id bigserial primary key,
  company_id integer not null references public.companies(id) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('receiver', 'qc')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (company_id, auth_user_id, role)
);

create index if not exists company_handoff_reviewers_user_idx
  on public.company_handoff_reviewers(auth_user_id, role, is_active);

alter table public.company_handoff_reviewers enable row level security;
revoke all on public.company_handoff_reviewers from public, anon, authenticated;
grant select, insert, update, delete on public.company_handoff_reviewers to service_role;
grant usage, select on sequence public.company_handoff_reviewers_id_seq to service_role;

-- Serialize dependency graph writes and enforce acyclic links in the database.
-- The transaction-scoped advisory lock makes the recursive cycle check race-safe.
create or replace function public.link_task_dependency(
  p_task_id integer,
  p_depends_on_task_id integer,
  p_acceptance_criteria jsonb
)
returns jsonb
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_downstream_status text;
  v_prerequisite_id integer;
  v_dependency public.task_dependencies%rowtype;
  v_cycle boolean;
begin
  if p_task_id is null or p_depends_on_task_id is null
     or p_task_id < 1 or p_depends_on_task_id < 1 then
    return jsonb_build_object('ok', false, 'code', 'invalid_task_id');
  end if;
  if p_task_id = p_depends_on_task_id then
    return jsonb_build_object('ok', false, 'code', 'self_dependency');
  end if;
  if jsonb_typeof(p_acceptance_criteria) is distinct from 'array' then
    return jsonb_build_object('ok', false, 'code', 'invalid_acceptance_criteria');
  end if;
  if jsonb_array_length(p_acceptance_criteria) = 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_acceptance_criteria');
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_acceptance_criteria) criterion
    where jsonb_typeof(criterion) <> 'string'
       or length(trim(criterion #>> '{}')) = 0
  ) then
    return jsonb_build_object('ok', false, 'code', 'invalid_acceptance_criteria');
  end if;

  perform pg_advisory_xact_lock(20261202, 84);

  select status into v_downstream_status
  from public.tasks
  where id = p_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'task_not_found');
  end if;
  if v_downstream_status <> 'queued' then
    return jsonb_build_object('ok', false, 'code', 'downstream_not_queued');
  end if;

  select id into v_prerequisite_id
  from public.tasks
  where id = p_depends_on_task_id;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'prerequisite_not_found');
  end if;

  with recursive dependency_path(task_id) as (
    select p_depends_on_task_id
    union
    select d.depends_on_task_id
    from public.task_dependencies d
    join dependency_path path on d.task_id = path.task_id
  )
  select exists (
    select 1 from dependency_path where task_id = p_task_id
  ) into v_cycle;

  if v_cycle then
    return jsonb_build_object('ok', false, 'code', 'cycle');
  end if;

  insert into public.task_dependencies (
    task_id, depends_on_task_id, acceptance_criteria, handoff_status
  )
  values (
    p_task_id, p_depends_on_task_id, p_acceptance_criteria, 'pending'
  )
  returning * into v_dependency;

  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$$;

revoke all on function public.link_task_dependency(integer, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.link_task_dependency(integer, integer, jsonb)
  to service_role;

-- The claim and run ledger share one PostgreSQL transaction. A ledger insert failure
-- rolls back the task + agent state changes rather than leaving an untracked claim.
alter table public.agent_runs add column if not exists run_key uuid;
create unique index if not exists agent_runs_run_key_unique
  on public.agent_runs(run_key) where run_key is not null;

drop function if exists public.claim_agent_task(integer, integer, text, text, timestamptz);

-- Enforce dependency readiness atomically at the task claim boundary.
-- Lock producer task rows before handoff rows, in stable order.
create or replace function public.claim_agent_task(
  p_task_id integer,
  p_agent_id integer,
  p_agent_name text,
  p_lease_token text,
  p_now timestamptz,
  p_lifecycle_profile_id bigint,
  p_provider text,
  p_model text,
  p_input_text text,
  p_run_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_task public.tasks%rowtype;
  v_agent public.agents%rowtype;
  v_prerequisite record;
  v_dependency record;
  v_run_id bigint;
begin
  if p_run_key is null
     or coalesce(length(trim(p_lease_token)), 0) = 0
     or coalesce(length(trim(p_provider)), 0) = 0
     or coalesce(length(trim(p_model)), 0) = 0
     or coalesce(length(trim(p_input_text)), 0) = 0 then
    return jsonb_build_object('claimed', false, 'reason', 'invalid_run_metadata');
  end if;

  select * into v_task
  from public.tasks
  where id = p_task_id and status = 'queued'
  for update;

  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'task_claimed');
  end if;

  for v_prerequisite in
    select p.id, p.status
    from public.tasks p
    join public.task_dependencies d on d.depends_on_task_id = p.id
    where d.task_id = p_task_id
    order by p.id
    for update of p
  loop
    if v_prerequisite.status <> 'done' then
      return jsonb_build_object(
        'claimed', false,
        'reason', 'dependency_blocked',
        'producer_task_id', v_prerequisite.id
      );
    end if;
  end loop;

  for v_dependency in
    select d.id, d.handoff_status
    from public.task_dependencies d
    where d.task_id = p_task_id
    order by d.id
    for update
  loop
    if v_dependency.handoff_status <> 'accepted' then
      return jsonb_build_object(
        'claimed', false,
        'reason', 'handoff_not_accepted',
        'dependency_id', v_dependency.id,
        'handoff_status', v_dependency.handoff_status
      );
    end if;
  end loop;

  update public.agents
  set status = 'busy',
      current_task = 'Running task #' || p_task_id || ' · lease ' ||
        left(p_lease_token, 8) || ': ' ||
        (select title from public.tasks where id = p_task_id)
  where id = p_agent_id
    and lower(coalesce(status, '')) in ('idle', 'active', 'available', 'error')
  returning * into v_agent;

  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'agent_busy');
  end if;

  update public.tasks
  set status = 'running',
      progress = 10,
      started_at = p_now,
      completed_at = null,
      error = null,
      attempts = coalesce(attempts, 0) + 1,
      agent_name = p_agent_name,
      claimed_agent_id = p_agent_id,
      lease_expires_at = p_now + interval '10 minutes',
      lease_token = p_lease_token
  where id = p_task_id and status = 'queued'
  returning * into v_task;

  if not found then
    update public.agents
    set status = 'idle', current_task = null
    where id = p_agent_id
      and status = 'busy'
      and current_task like 'Running task #' || p_task_id ||
        ' · lease ' || left(p_lease_token, 8) || ':%';
    return jsonb_build_object('claimed', false, 'reason', 'task_claimed');
  end if;

  insert into public.agent_runs (
    run_key, task_id, agent_id, lifecycle_profile_id, provider, model,
    status, input_text, started_at
  )
  values (
    p_run_key, p_task_id, p_agent_id, p_lifecycle_profile_id, p_provider, p_model,
    'running', p_input_text, p_now
  )
  returning id into v_run_id;

  return jsonb_build_object(
    'claimed', true,
    'run_id', v_run_id,
    'run_key', p_run_key,
    'task', to_jsonb(v_task),
    'agent', to_jsonb(v_agent)
  );
end;
$$;

revoke all on function public.claim_agent_task(integer, integer, text, text, timestamptz, bigint, text, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_agent_task(integer, integer, text, text, timestamptz, bigint, text, text, text, uuid)
  to service_role;


-- The pre-existing lease recovery routine wrote agent_runs.status='error', which
-- violates the agent_runs status constraint ('running','succeeded','failed').
-- Keep recovery consistent with the ledger contract.
create or replace function public.recover_stale_agent_tasks(p_now timestamptz)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_task record;
  v_count integer := 0;
  v_marker text;
begin
  for v_task in
    select id, claimed_agent_id, lease_token, agent_name
    from public.tasks
    where status = 'running'
      and lease_expires_at is not null
      and lease_expires_at < p_now
    order by id
    for update
  loop
    select 'Running task #' || v_task.id || ' · lease ' || left(v_task.lease_token, 8) || ': ' || title
      into v_marker
    from public.tasks
    where id = v_task.id;

    update public.tasks
    set status = 'error',
        progress = 0,
        completed_at = p_now,
        claimed_agent_id = null,
        lease_expires_at = null,
        lease_token = null,
        error = 'Worker lease expired. Inspect saved draft/files before requeueing.'
    where id = v_task.id and lease_token = v_task.lease_token;

    update public.agents
    set status = 'idle', current_task = null
    where id = v_task.claimed_agent_id
      and status = 'busy'
      and current_task = v_marker;

    update public.agent_runs
    set status = 'failed',
        completed_at = p_now,
        error = 'Worker lease expired'
    where task_id = v_task.id and status = 'running';

    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.recover_stale_agent_tasks(timestamptz)
  from public, anon, authenticated;
grant execute on function public.recover_stale_agent_tasks(timestamptz)
  to service_role;


-- Requeue and downstream handoff invalidation commit as one transaction.
-- A single advisory lock serializes dependency graph mutations and handoff invalidation.
create or replace function public.requeue_task_and_invalidate_handoffs(
  p_task_id integer,
  p_patch jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $requeue$
declare
  v_task public.tasks%rowtype;
begin
  if p_task_id is null or p_task_id < 1 then
    raise exception 'Valid task id required';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'Task patch must be a JSON object';
  end if;

  perform pg_advisory_xact_lock(20261202, 84);

  select * into v_task
  from public.tasks
  where id = p_task_id
  for update;
  if not found then
    return null;
  end if;

  update public.tasks
  set status = 'queued',
      progress = 0,
      error = null,
      started_at = null,
      completed_at = null,
      claimed_agent_id = null,
      lease_expires_at = null,
      lease_token = null,
      agent_name = case when p_patch ? 'agent_name' then p_patch->>'agent_name' else agent_name end,
      youtube_account_id = case when p_patch ? 'youtube_account_id' then p_patch->>'youtube_account_id' else youtube_account_id end,
      reference_url = case when p_patch ? 'reference_url' then p_patch->>'reference_url' else reference_url end
  where id = p_task_id
  returning * into v_task;

  with recursive affected(task_id) as (
    select p_task_id
    union
    select d.task_id
    from public.task_dependencies d
    join affected a on d.depends_on_task_id = a.task_id
  )
  update public.task_dependencies d
  set handoff_status = 'stale',
      accepted_at = null,
      accepted_by = null,
      rejection_reason = 'Producer task was re-queued; previous artifact handoffs are stale.'
  from affected a
  where d.depends_on_task_id = a.task_id
    and d.handoff_status in ('accepted', 'submitted');

  return to_jsonb(v_task);
end;
$requeue$;

revoke all on function public.requeue_task_and_invalidate_handoffs(integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.requeue_task_and_invalidate_handoffs(integer, jsonb)
  to service_role;


-- Serialize handoff submission/acceptance with producer requeue and re-check producer status under lock.
create or replace function public.submit_task_handoff(
  p_dependency_id bigint,
  p_producer_task_id integer,
  p_expected_status text,
  p_artifact_uri text,
  p_artifact_sha256 text,
  p_artifact_version integer,
  p_spec_version text,
  p_qc_evidence jsonb,
  p_submitted_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $submit$
declare
  v_producer_status text;
  v_dependency public.task_dependencies%rowtype;
begin
  if p_expected_status is null or p_expected_status not in ('pending', 'rejected', 'stale') then
    return jsonb_build_object('ok', false, 'code', 'invalid_handoff_state');
  end if;

  if p_dependency_id is null or p_dependency_id < 1
     or p_producer_task_id is null or p_producer_task_id < 1
     or coalesce(p_artifact_uri, '') !~ '^https://[^[:space:]]+$'
     or coalesce(p_artifact_sha256, '') !~ '^[a-fA-F0-9]{64}$'
     or p_artifact_version is null or p_artifact_version < 1
     or coalesce(length(trim(p_spec_version)), 0) = 0
     or jsonb_typeof(p_qc_evidence) is distinct from 'object'
     or p_submitted_at is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_handoff_evidence');
  end if;

  perform pg_advisory_xact_lock(20261202, 84);

  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'submitted',
      artifact_uri = p_artifact_uri,
      artifact_sha256 = lower(p_artifact_sha256),
      artifact_version = p_artifact_version,
      spec_version = p_spec_version,
      qc_evidence = p_qc_evidence,
      submitted_at = p_submitted_at,
      accepted_at = null,
      accepted_by = null,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = p_expected_status
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;

  with recursive affected(task_id) as (
    select p_producer_task_id
    union
    select d.task_id
    from public.task_dependencies d
    join affected a on d.depends_on_task_id = a.task_id
  )
  update public.task_dependencies d
  set handoff_status = 'stale',
      accepted_at = null,
      accepted_by = null,
      rejection_reason = 'Upstream artifact changed; resubmit and re-review.'
  from affected a
  where d.depends_on_task_id = a.task_id
    and d.id <> p_dependency_id
    and d.handoff_status in ('accepted', 'submitted');

  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$submit$;

revoke all on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  to service_role;

create or replace function public.accept_task_handoff(
  p_dependency_id bigint,
  p_producer_task_id integer,
  p_accepted_at timestamptz,
  p_accepted_by text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $accept$
declare
  v_producer_status text;
  v_dependency public.task_dependencies%rowtype;
begin
  if p_dependency_id is null or p_dependency_id < 1
     or p_producer_task_id is null or p_producer_task_id < 1
     or p_accepted_at is null
     or coalesce(length(trim(p_accepted_by)), 0) = 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_acceptance');
  end if;

  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'accepted',
      accepted_at = p_accepted_at,
      accepted_by = p_accepted_by,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = 'submitted'
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;
  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$accept$;

revoke all on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  to service_role;

     or coalesce(p_artifact_sha256, '') !~ '^[a-fA-F0-9]{64}
  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'submitted',
      artifact_uri = p_artifact_uri,
      artifact_sha256 = lower(p_artifact_sha256),
      artifact_version = p_artifact_version,
      spec_version = p_spec_version,
      qc_evidence = p_qc_evidence,
      submitted_at = p_submitted_at,
      accepted_at = null,
      accepted_by = null,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = p_expected_status
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;

  with recursive affected(task_id) as (
    select p_producer_task_id
    union
    select d.task_id
    from public.task_dependencies d
    join affected a on d.depends_on_task_id = a.task_id
  )
  update public.task_dependencies d
  set handoff_status = 'stale',
      accepted_at = null,
      accepted_by = null,
      rejection_reason = 'Upstream artifact changed; resubmit and re-review.'
  from affected a
  where d.depends_on_task_id = a.task_id
    and d.id <> p_dependency_id
    and d.handoff_status in ('accepted', 'submitted');

  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$submit$;

revoke all on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  to service_role;

create or replace function public.accept_task_handoff(
  p_dependency_id bigint,
  p_producer_task_id integer,
  p_accepted_at timestamptz,
  p_accepted_by text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $accept$
declare
  v_producer_status text;
  v_dependency public.task_dependencies%rowtype;
begin
  if p_dependency_id is null or p_dependency_id < 1
     or p_producer_task_id is null or p_producer_task_id < 1
     or p_accepted_at is null
     or coalesce(length(trim(p_accepted_by)), 0) = 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_acceptance');
  end if;

  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'accepted',
      accepted_at = p_accepted_at,
      accepted_by = p_accepted_by,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = 'submitted'
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;
  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$accept$;

revoke all on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  to service_role;

     or p_artifact_version is null or p_artifact_version < 1
     or coalesce(length(trim(p_spec_version)), 0) = 0
     or jsonb_typeof(p_qc_evidence) is distinct from 'object'
     or p_submitted_at is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_handoff_evidence');
  end if;

  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'submitted',
      artifact_uri = p_artifact_uri,
      artifact_sha256 = lower(p_artifact_sha256),
      artifact_version = p_artifact_version,
      spec_version = p_spec_version,
      qc_evidence = p_qc_evidence,
      submitted_at = p_submitted_at,
      accepted_at = null,
      accepted_by = null,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = p_expected_status
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;

  with recursive affected(task_id) as (
    select p_producer_task_id
    union
    select d.task_id
    from public.task_dependencies d
    join affected a on d.depends_on_task_id = a.task_id
  )
  update public.task_dependencies d
  set handoff_status = 'stale',
      accepted_at = null,
      accepted_by = null,
      rejection_reason = 'Upstream artifact changed; resubmit and re-review.'
  from affected a
  where d.depends_on_task_id = a.task_id
    and d.id <> p_dependency_id
    and d.handoff_status in ('accepted', 'submitted');

  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$submit$;

revoke all on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  to service_role;

create or replace function public.accept_task_handoff(
  p_dependency_id bigint,
  p_producer_task_id integer,
  p_accepted_at timestamptz,
  p_accepted_by text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $accept$
declare
  v_producer_status text;
  v_dependency public.task_dependencies%rowtype;
begin
  if p_dependency_id is null or p_dependency_id < 1
     or p_producer_task_id is null or p_producer_task_id < 1
     or p_accepted_at is null
     or coalesce(length(trim(p_accepted_by)), 0) = 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_acceptance');
  end if;

  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'accepted',
      accepted_at = p_accepted_at,
      accepted_by = p_accepted_by,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = 'submitted'
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;
  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$accept$;

revoke all on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  to service_role;

     or coalesce(p_artifact_sha256, '') !~ '^[a-fA-F0-9]{64}  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'submitted',
      artifact_uri = p_artifact_uri,
      artifact_sha256 = lower(p_artifact_sha256),
      artifact_version = p_artifact_version,
      spec_version = p_spec_version,
      qc_evidence = p_qc_evidence,
      submitted_at = p_submitted_at,
      accepted_at = null,
      accepted_by = null,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = p_expected_status
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;

  with recursive affected(task_id) as (
    select p_producer_task_id
    union
    select d.task_id
    from public.task_dependencies d
    join affected a on d.depends_on_task_id = a.task_id
  )
  update public.task_dependencies d
  set handoff_status = 'stale',
      accepted_at = null,
      accepted_by = null,
      rejection_reason = 'Upstream artifact changed; resubmit and re-review.'
  from affected a
  where d.depends_on_task_id = a.task_id
    and d.id <> p_dependency_id
    and d.handoff_status in ('accepted', 'submitted');

  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$submit$;

revoke all on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  to service_role;

create or replace function public.accept_task_handoff(
  p_dependency_id bigint,
  p_producer_task_id integer,
  p_accepted_at timestamptz,
  p_accepted_by text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $accept$
declare
  v_producer_status text;
  v_dependency public.task_dependencies%rowtype;
begin
  if p_dependency_id is null or p_dependency_id < 1
     or p_producer_task_id is null or p_producer_task_id < 1
     or p_accepted_at is null
     or coalesce(length(trim(p_accepted_by)), 0) = 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_acceptance');
  end if;

  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'accepted',
      accepted_at = p_accepted_at,
      accepted_by = p_accepted_by,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = 'submitted'
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;
  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$accept$;

revoke all on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  to service_role;

     or coalesce(p_artifact_sha256, '') !~ '^[a-fA-F0-9]{64}
  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'submitted',
      artifact_uri = p_artifact_uri,
      artifact_sha256 = lower(p_artifact_sha256),
      artifact_version = p_artifact_version,
      spec_version = p_spec_version,
      qc_evidence = p_qc_evidence,
      submitted_at = p_submitted_at,
      accepted_at = null,
      accepted_by = null,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = p_expected_status
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;

  with recursive affected(task_id) as (
    select p_producer_task_id
    union
    select d.task_id
    from public.task_dependencies d
    join affected a on d.depends_on_task_id = a.task_id
  )
  update public.task_dependencies d
  set handoff_status = 'stale',
      accepted_at = null,
      accepted_by = null,
      rejection_reason = 'Upstream artifact changed; resubmit and re-review.'
  from affected a
  where d.depends_on_task_id = a.task_id
    and d.id <> p_dependency_id
    and d.handoff_status in ('accepted', 'submitted');

  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$submit$;

revoke all on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  to service_role;

create or replace function public.accept_task_handoff(
  p_dependency_id bigint,
  p_producer_task_id integer,
  p_accepted_at timestamptz,
  p_accepted_by text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $accept$
declare
  v_producer_status text;
  v_dependency public.task_dependencies%rowtype;
begin
  if p_dependency_id is null or p_dependency_id < 1
     or p_producer_task_id is null or p_producer_task_id < 1
     or p_accepted_at is null
     or coalesce(length(trim(p_accepted_by)), 0) = 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_acceptance');
  end if;

  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'accepted',
      accepted_at = p_accepted_at,
      accepted_by = p_accepted_by,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = 'submitted'
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;
  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$accept$;

revoke all on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  to service_role;

     or p_artifact_version is null or p_artifact_version < 1
     or coalesce(length(trim(p_spec_version)), 0) = 0
     or jsonb_typeof(p_qc_evidence) is distinct from 'object'
     or p_submitted_at is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_handoff_evidence');
  end if;

  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'submitted',
      artifact_uri = p_artifact_uri,
      artifact_sha256 = lower(p_artifact_sha256),
      artifact_version = p_artifact_version,
      spec_version = p_spec_version,
      qc_evidence = p_qc_evidence,
      submitted_at = p_submitted_at,
      accepted_at = null,
      accepted_by = null,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = p_expected_status
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;

  with recursive affected(task_id) as (
    select p_producer_task_id
    union
    select d.task_id
    from public.task_dependencies d
    join affected a on d.depends_on_task_id = a.task_id
  )
  update public.task_dependencies d
  set handoff_status = 'stale',
      accepted_at = null,
      accepted_by = null,
      rejection_reason = 'Upstream artifact changed; resubmit and re-review.'
  from affected a
  where d.depends_on_task_id = a.task_id
    and d.id <> p_dependency_id
    and d.handoff_status in ('accepted', 'submitted');

  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$submit$;

revoke all on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  to service_role;

create or replace function public.accept_task_handoff(
  p_dependency_id bigint,
  p_producer_task_id integer,
  p_accepted_at timestamptz,
  p_accepted_by text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $accept$
declare
  v_producer_status text;
  v_dependency public.task_dependencies%rowtype;
begin
  if p_dependency_id is null or p_dependency_id < 1
     or p_producer_task_id is null or p_producer_task_id < 1
     or p_accepted_at is null
     or coalesce(length(trim(p_accepted_by)), 0) = 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_acceptance');
  end if;

  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'accepted',
      accepted_at = p_accepted_at,
      accepted_by = p_accepted_by,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = 'submitted'
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;
  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$accept$;

revoke all on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  to service_role;

     or p_artifact_version is null or p_artifact_version < 1
     or coalesce(length(trim(p_spec_version)), 0) = 0
     or jsonb_typeof(p_qc_evidence) is distinct from 'object'
     or p_submitted_at is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_handoff_evidence');
  end if;

  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'submitted',
      artifact_uri = p_artifact_uri,
      artifact_sha256 = lower(p_artifact_sha256),
      artifact_version = p_artifact_version,
      spec_version = p_spec_version,
      qc_evidence = p_qc_evidence,
      submitted_at = p_submitted_at,
      accepted_at = null,
      accepted_by = null,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = p_expected_status
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;

  with recursive affected(task_id) as (
    select p_producer_task_id
    union
    select d.task_id
    from public.task_dependencies d
    join affected a on d.depends_on_task_id = a.task_id
  )
  update public.task_dependencies d
  set handoff_status = 'stale',
      accepted_at = null,
      accepted_by = null,
      rejection_reason = 'Upstream artifact changed; resubmit and re-review.'
  from affected a
  where d.depends_on_task_id = a.task_id
    and d.id <> p_dependency_id
    and d.handoff_status in ('accepted', 'submitted');

  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$submit$;

revoke all on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  to service_role;

create or replace function public.accept_task_handoff(
  p_dependency_id bigint,
  p_producer_task_id integer,
  p_accepted_at timestamptz,
  p_accepted_by text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $accept$
declare
  v_producer_status text;
  v_dependency public.task_dependencies%rowtype;
begin
  if p_dependency_id is null or p_dependency_id < 1
     or p_producer_task_id is null or p_producer_task_id < 1
     or p_accepted_at is null
     or coalesce(length(trim(p_accepted_by)), 0) = 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_acceptance');
  end if;

  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'accepted',
      accepted_at = p_accepted_at,
      accepted_by = p_accepted_by,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = 'submitted'
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;
  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$accept$;

revoke all on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  to service_role;

     or coalesce(p_artifact_sha256, '') !~ '^[a-fA-F0-9]{64}
  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'submitted',
      artifact_uri = p_artifact_uri,
      artifact_sha256 = lower(p_artifact_sha256),
      artifact_version = p_artifact_version,
      spec_version = p_spec_version,
      qc_evidence = p_qc_evidence,
      submitted_at = p_submitted_at,
      accepted_at = null,
      accepted_by = null,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = p_expected_status
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;

  with recursive affected(task_id) as (
    select p_producer_task_id
    union
    select d.task_id
    from public.task_dependencies d
    join affected a on d.depends_on_task_id = a.task_id
  )
  update public.task_dependencies d
  set handoff_status = 'stale',
      accepted_at = null,
      accepted_by = null,
      rejection_reason = 'Upstream artifact changed; resubmit and re-review.'
  from affected a
  where d.depends_on_task_id = a.task_id
    and d.id <> p_dependency_id
    and d.handoff_status in ('accepted', 'submitted');

  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$submit$;

revoke all on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  to service_role;

create or replace function public.accept_task_handoff(
  p_dependency_id bigint,
  p_producer_task_id integer,
  p_accepted_at timestamptz,
  p_accepted_by text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $accept$
declare
  v_producer_status text;
  v_dependency public.task_dependencies%rowtype;
begin
  if p_dependency_id is null or p_dependency_id < 1
     or p_producer_task_id is null or p_producer_task_id < 1
     or p_accepted_at is null
     or coalesce(length(trim(p_accepted_by)), 0) = 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_acceptance');
  end if;

  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'accepted',
      accepted_at = p_accepted_at,
      accepted_by = p_accepted_by,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = 'submitted'
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;
  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$accept$;

revoke all on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  to service_role;

     or p_artifact_version is null or p_artifact_version < 1
     or coalesce(length(trim(p_spec_version)), 0) = 0
     or jsonb_typeof(p_qc_evidence) is distinct from 'object'
     or p_submitted_at is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_handoff_evidence');
  end if;

  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'submitted',
      artifact_uri = p_artifact_uri,
      artifact_sha256 = lower(p_artifact_sha256),
      artifact_version = p_artifact_version,
      spec_version = p_spec_version,
      qc_evidence = p_qc_evidence,
      submitted_at = p_submitted_at,
      accepted_at = null,
      accepted_by = null,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = p_expected_status
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;

  with recursive affected(task_id) as (
    select p_producer_task_id
    union
    select d.task_id
    from public.task_dependencies d
    join affected a on d.depends_on_task_id = a.task_id
  )
  update public.task_dependencies d
  set handoff_status = 'stale',
      accepted_at = null,
      accepted_by = null,
      rejection_reason = 'Upstream artifact changed; resubmit and re-review.'
  from affected a
  where d.depends_on_task_id = a.task_id
    and d.id <> p_dependency_id
    and d.handoff_status in ('accepted', 'submitted');

  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$submit$;

revoke all on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.submit_task_handoff(bigint, integer, text, text, text, integer, text, jsonb, timestamptz)
  to service_role;

create or replace function public.accept_task_handoff(
  p_dependency_id bigint,
  p_producer_task_id integer,
  p_accepted_at timestamptz,
  p_accepted_by text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $accept$
declare
  v_producer_status text;
  v_dependency public.task_dependencies%rowtype;
begin
  if p_dependency_id is null or p_dependency_id < 1
     or p_producer_task_id is null or p_producer_task_id < 1
     or p_accepted_at is null
     or coalesce(length(trim(p_accepted_by)), 0) = 0 then
    return jsonb_build_object('ok', false, 'code', 'invalid_acceptance');
  end if;

  perform pg_advisory_xact_lock(20261202, 84);
  select status into v_producer_status
  from public.tasks
  where id = p_producer_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'producer_not_found');
  end if;
  if v_producer_status <> 'done' then
    return jsonb_build_object('ok', false, 'code', 'producer_not_done');
  end if;

  update public.task_dependencies
  set handoff_status = 'accepted',
      accepted_at = p_accepted_at,
      accepted_by = p_accepted_by,
      rejection_reason = null
  where id = p_dependency_id
    and depends_on_task_id = p_producer_task_id
    and handoff_status = 'submitted'
  returning * into v_dependency;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'handoff_state_changed');
  end if;
  return jsonb_build_object('ok', true, 'dependency', to_jsonb(v_dependency));
end;
$accept$;

revoke all on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.accept_task_handoff(bigint, integer, timestamptz, text)
  to service_role;
