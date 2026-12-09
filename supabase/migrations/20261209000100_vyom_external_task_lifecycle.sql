-- Direct external Vyom lifecycle. No Autopolis agent or Construction identity is created.
create schema if not exists autopolis_private;

alter table public.tasks
  add column if not exists vyom_source_revision uuid,
  add column if not exists vyom_claimed_revision uuid,
  add column if not exists vyom_previous_assigned_agent_id integer,
  add column if not exists vyom_attempts integer not null default 0,
  add column if not exists vyom_last_progress integer not null default 0;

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

  if coalesce(t.vyom_attempts, 0) >= 5
     or t.status not in ('queued', 'error')
     or coalesce(t.error, '') ilike '%superseded%'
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
    vyom_attempts = coalesce(vyom_attempts, 0) + 1,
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
    progress = greatest(progress, least(90, greatest(10, coalesce(p_progress, 10)))),
    vyom_last_progress = greatest(coalesce(vyom_last_progress, 0), least(90, greatest(10, coalesce(p_progress, 10))))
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
    status = case when coalesce(vyom_attempts, 0) < 5 then 'queued' else 'error' end,
    vyom_last_progress = greatest(coalesce(vyom_last_progress, 0), coalesce(progress, 0)),
    progress = 0,
    started_at = null,
    completed_at = case when coalesce(vyom_attempts, 0) < 5 then null else p_now end,
    claimed_agent_id = null,
    assigned_agent_id = null,
    lease_expires_at = null,
    lease_token = null,
    vyom_claimed_revision = null,
    agent_name = 'Vyom',
    error = case when coalesce(vyom_attempts, 0) < 5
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
    vyom_last_progress = greatest(coalesce(vyom_last_progress, 0), coalesce(progress, 0)),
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
    from jsonb_array_elements(p_evidence->'checks') as items(value)
    where value->>'passed' is distinct from 'true';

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
    vyom_last_progress = 100,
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
    status = case when coalesce(vyom_attempts, 0) < 5 then 'queued' else 'error' end,
    vyom_last_progress = greatest(coalesce(vyom_last_progress, 0), coalesce(progress, 0)),
    progress = 0,
    started_at = null,
    completed_at = case when coalesce(vyom_attempts, 0) < 5 then null else p_now end,
    error = case when coalesce(vyom_attempts, 0) < 5
      then 'Previous worker lease expired; Vyom will recover the task and reconcile existing artifacts and draft PR.'
      else 'Vyom lease expired after five Vyom attempts. Owner review is required before retry.' end,
    vyom_previous_assigned_agent_id = coalesce(vyom_previous_assigned_agent_id, assigned_agent_id),
    assigned_agent_id = null,
    claimed_agent_id = null,
    lease_expires_at = null,
    lease_token = null,
    vyom_claimed_revision = null,
    agent_name = null
  where status in ('running', 'in_progress', 'executing')
    and lease_token is not null
    and lease_expires_at is not null
    and lease_expires_at <= p_now;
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

alter table public.tasks
  add column if not exists vyom_scope_key text;

create unique index if not exists tasks_vyom_scope_key_uidx
  on public.tasks(vyom_scope_key)
  where vyom_scope_key is not null;

create or replace function public.ensure_vyom_scope_tasks(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $scope$
declare
  item jsonb;
  v_company_id integer;
  v_scope_key text;
  v_title text;
  v_description text;
  v_task_id integer;
  v_created boolean;
  v_results jsonb := '[]'::jsonb;
  v_count integer := 0;
begin
  if p_items is null or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Vyom scope tasks must be a JSON array';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'Vyom scope tasks must contain at most 50 items';
  end if;

  for item in select value from jsonb_array_elements(p_items)
  loop
    v_count := v_count + 1;
    v_company_id := (item->>'company_id')::integer;
    v_scope_key := item->>'scope_key';
    v_title := item->>'title';
    v_description := item->>'description';

    if v_company_id is null or v_company_id < 14 or v_company_id > 50
       or (
         v_scope_key is distinct from ('autopolis-royal-v3:company:' || v_company_id::text || ':baseline-v1')
         and (v_company_id <> 18 or v_scope_key is distinct from 'autopolis-royal-v3:company:18:citywide-db-v1')
       )
       or coalesce(length(btrim(v_title)), 0) not between 1 and 120
       or coalesce(length(btrim(v_description)), 0) not between 1 and 5000
       or item->>'deliverable_type' is distinct from 'code'
       or item->>'priority' is distinct from 'high' then
      raise exception 'Invalid Vyom Autopolis scope task at item %', v_count;
    end if;

    v_task_id := null;
    insert into public.tasks (
      title, description, status, progress, priority, company_id,
      agent_name, deliverable_type, attempts, vyom_scope_key
    ) values (
      btrim(v_title), btrim(v_description), 'queued', 0, 'high', v_company_id,
      'Vyom', 'code', 0, v_scope_key
    )
    on conflict (vyom_scope_key) where vyom_scope_key is not null do nothing
    returning id into v_task_id;

    v_created := v_task_id is not null;
    if not v_created then
      select id into v_task_id from public.tasks where vyom_scope_key = v_scope_key;
    end if;

    if v_task_id is null then
      raise exception 'Vyom scope task idempotency lookup failed for company %', v_company_id;
    end if;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'scope_key', v_scope_key,
      'task_id', v_task_id,
      'created', v_created
    ));
  end loop;

  return jsonb_build_object('count', v_count, 'tasks', v_results);
end
$scope$;

revoke all on function public.ensure_vyom_scope_tasks(jsonb) from public, anon, authenticated;
grant execute on function public.ensure_vyom_scope_tasks(jsonb) to service_role;

alter table autopolis_private.company_deliverable_files add column if not exists vyom_lease_token text;

drop function if exists public.list_company_artifact_files_for_task(integer);
create function public.list_company_artifact_files_for_task(p_task_id integer)
returns table(path text, mime_type text, size_bytes integer, updated_at timestamptz, vyom_lease_token text)
language sql
security definer
set search_path = pg_catalog, autopolis_private
as $artifact$
  select f.path, f.mime_type, octet_length(f.content), f.updated_at, f.vyom_lease_token
  from autopolis_private.company_deliverable_files f
  where f.task_id = p_task_id
  order by f.path;
$artifact$;

revoke all on function public.list_company_artifact_files_for_task(integer) from public, anon, authenticated;
grant execute on function public.list_company_artifact_files_for_task(integer) to service_role;

create or replace function public.write_company_artifact_file(
  p_task_id integer, p_path text, p_content text, p_mime_type text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, autopolis_private
as $legacy_artifact$
declare
  v_count integer;
  v_bytes bigint;
begin
  insert into autopolis_private.company_deliverable_files(task_id, path, content, mime_type)
  values (p_task_id, p_path, p_content, p_mime_type)
  on conflict (task_id, path) do update
    set content = excluded.content,
        mime_type = excluded.mime_type,
        vyom_lease_token = null,
        updated_at = clock_timestamp();

  select count(*), coalesce(sum(octet_length(content)), 0)
    into v_count, v_bytes
  from autopolis_private.company_deliverable_files
  where task_id = p_task_id;

  if v_count > 20 or v_bytes > 500000 then
    raise exception 'Artifact task limit exceeded: maximum 20 files and 500 KB total';
  end if;

  return jsonb_build_object('file_count', v_count, 'total_bytes', v_bytes);
end
$legacy_artifact$;

create or replace function public.write_vyom_artifact_file(
  p_task_id integer,
  p_lease_token text,
  p_path text,
  p_content text,
  p_mime_type text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, autopolis_private
as $vyom_artifact$
declare
  v_count integer;
  v_bytes bigint;
begin
  if p_task_id is null or p_task_id <= 0
     or p_lease_token !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     or coalesce(length(btrim(p_path)), 0) not between 1 and 500
     or coalesce(length(p_content), 0) not between 1 and 100000
     or coalesce(length(btrim(p_mime_type)), 0) not between 1 and 120 then
    raise exception 'Invalid Vyom artifact write request';
  end if;

  if not exists (
    select 1 from public.tasks t
    where t.id = p_task_id
      and t.status = 'running'
      and t.agent_name = 'Vyom'
      and t.claimed_agent_id is null
      and t.lease_token = p_lease_token
      and t.lease_expires_at > clock_timestamp()
      and t.vyom_claimed_revision = t.vyom_source_revision
  ) then
    raise exception 'Vyom artifact write rejected: task lease is invalid or expired';
  end if;

  insert into autopolis_private.company_deliverable_files(
    task_id, path, content, mime_type, vyom_lease_token
  ) values (
    p_task_id, btrim(p_path), p_content, btrim(p_mime_type), p_lease_token
  )
  on conflict (task_id, path) do update
    set content = excluded.content,
        mime_type = excluded.mime_type,
        vyom_lease_token = excluded.vyom_lease_token,
        updated_at = clock_timestamp();

  select count(*), coalesce(sum(octet_length(content)), 0)
    into v_count, v_bytes
  from autopolis_private.company_deliverable_files
  where task_id = p_task_id;

  if v_count > 20 or v_bytes > 500000 then
    raise exception 'Artifact task limit exceeded: maximum 20 files and 500 KB total';
  end if;

  return jsonb_build_object('file_count', v_count, 'total_bytes', v_bytes);
end
$vyom_artifact$;

revoke all on function public.write_company_artifact_file(integer, text, text, text) from public, anon, authenticated;
revoke all on function public.write_vyom_artifact_file(integer, text, text, text, text) from public, anon, authenticated;
grant execute on function public.write_company_artifact_file(integer, text, text, text) to service_role;
grant execute on function public.write_vyom_artifact_file(integer, text, text, text, text) to service_role;
