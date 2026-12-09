create schema if not exists autopolis_private;
-- Direct external Vyom executor lifecycle. No Autopolis agent or Vyom Construction identity is created.
create table if not exists autopolis_private.vyom_task_verifications (
  verification_id uuid primary key default gen_random_uuid(),
  task_id integer not null references public.tasks(id) on delete cascade,
  lease_token text not null,
  status text not null check (status in ('verified','rejected')),
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
revoke all on table autopolis_private.vyom_task_verifications from public, anon, authenticated;
grant select, insert on table autopolis_private.vyom_task_verifications to service_role;

create index if not exists tasks_vyom_lease_idx
  on public.tasks(lease_expires_at)
  where status = 'running' and agent_name = 'Vyom' and lease_token is not null;

create or replace function public.claim_vyom_task(p_task_id integer,p_lease_token text,p_source_revision timestamptz,p_now timestamptz)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_task public.tasks%rowtype;
begin
  if p_task_id is null or p_task_id <= 0 or
     p_lease_token !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}

create or replace function public.heartbeat_vyom_task(p_task_id integer,p_lease_token text,p_progress integer,p_now timestamptz)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.tasks set lease_expires_at=p_now+interval '10 minutes',
    progress=greatest(progress,least(90,greatest(10,coalesce(p_progress,10))))
    where id=p_task_id and status='running' and agent_name='Vyom' and claimed_agent_id is null
      and lease_token=p_lease_token and lease_expires_at>p_now
      and vyom_source_revision=coalesce(updated_at,created_at);
  return found;
end $$;

create or replace function public.release_vyom_task(p_task_id integer,p_lease_token text,p_reason text,p_now timestamptz)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.tasks set status='queued',progress=0,started_at=null,completed_at=null,claimed_agent_id=null,
    lease_expires_at=null,lease_token=null,vyom_source_revision=null,agent_name='Vyom',error=left(coalesce(p_reason,'Vyom released task'),500)
    where id=p_task_id and status='running' and agent_name='Vyom' and claimed_agent_id is null
      and lease_token=p_lease_token and lease_expires_at>p_now;
  return found;
end $$;

create or replace function public.fail_vyom_task(p_task_id integer,p_lease_token text,p_reason text,p_now timestamptz)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.tasks set status='error',progress=0,completed_at=p_now,claimed_agent_id=null,
    lease_expires_at=null,lease_token=null,vyom_source_revision=null,agent_name='Vyom',error=left(coalesce(p_reason,'Vyom execution failed'),500)
    where id=p_task_id and status='running' and agent_name='Vyom' and claimed_agent_id is null and lease_token=p_lease_token;
  return found;
end $$;

create or replace function public.record_vyom_task_verification(p_task_id integer,p_lease_token text,p_evidence jsonb,p_now timestamptz)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, autopolis_private as $$
declare v_total integer; v_failed integer; v_status text; v_id uuid;
begin
  if jsonb_typeof(p_evidence)<>'object' or jsonb_typeof(p_evidence->'checks')<>'array' then
    raise exception 'Verification evidence must contain a checks array';
  end if;
  if not exists (
    select 1 from public.tasks t
    where t.id=p_task_id and t.status='running' and t.agent_name='Vyom'
      and t.claimed_agent_id is null and t.lease_token=p_lease_token
      and t.lease_expires_at>p_now
      and t.vyom_source_revision=coalesce(t.updated_at,t.created_at)
  ) then raise exception 'Vyom task lease is no longer active or source revision changed'; end if;
  select count(*) into v_total from jsonb_array_elements(p_evidence->'checks');
  select count(*) into v_failed from jsonb_array_elements(p_evidence->'checks') item where item->>'passed' is distinct from 'true';
  v_status := case when p_evidence->>'passed'='true' and v_total>0 and v_failed=0 then 'verified' else 'rejected' end;
  insert into autopolis_private.vyom_task_verifications(task_id,lease_token,status,evidence,created_at)
    values(p_task_id,p_lease_token,v_status,p_evidence,p_now) returning verification_id into v_id;
  return jsonb_build_object('verification_id',v_id,'status',v_status,'checks',v_total,'failed_checks',v_failed);
end $$;

create or replace function public.complete_vyom_task(p_task_id integer,p_lease_token text,p_verification_id uuid,p_result text,p_now timestamptz)
returns boolean language plpgsql security definer set search_path = pg_catalog, public, autopolis_private as $$
begin
  if not exists(select 1 from autopolis_private.vyom_task_verifications v where v.verification_id=p_verification_id
    and v.task_id=p_task_id and v.lease_token=p_lease_token and v.status='verified') then return false; end if;
  if exists(select 1 from public.tasks t where t.id=p_task_id and t.status='done')
     and exists(select 1 from autopolis_private.vyom_task_verifications v where v.verification_id=p_verification_id
       and v.task_id=p_task_id and v.lease_token=p_lease_token and v.status='verified') then return true; end if;
  update public.tasks set status='done',progress=100,completed_at=p_now,
    result=left(coalesce(p_result,'Completed by Vyom with verified evidence'),5000),error=null,
    claimed_agent_id=null,lease_expires_at=null,lease_token=null,vyom_source_revision=null,agent_name='Vyom',updated_at=p_now
    where id=p_task_id and status='running' and agent_name='Vyom' and claimed_agent_id is null
      and lease_token=p_lease_token and lease_expires_at>p_now
      and vyom_source_revision=coalesce(updated_at,created_at);
  return found;
end $$;

create or replace function public.recover_stale_vyom_tasks(p_now timestamptz)
returns integer language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_count integer;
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
    vyom_source_revision = null
    where status='running' and agent_name='Vyom' and claimed_agent_id is null
      and lease_expires_at is not null and lease_expires_at<p_now;
  get diagnostics v_count=row_count;
  return v_count;
end $$;

revoke all on function public.claim_vyom_task(integer,text,timestamptz,timestamptz) from public, anon, authenticated;
revoke all on function public.heartbeat_vyom_task(integer,text,integer,timestamptz) from public, anon, authenticated;
revoke all on function public.release_vyom_task(integer,text,text,timestamptz) from public, anon, authenticated;
revoke all on function public.fail_vyom_task(integer,text,text,timestamptz) from public, anon, authenticated;
revoke all on function public.record_vyom_task_verification(integer,text,jsonb,timestamptz) from public, anon, authenticated;
revoke all on function public.complete_vyom_task(integer,text,uuid,text,timestamptz) from public, anon, authenticated;
revoke all on function public.recover_stale_vyom_tasks(timestamptz) from public, anon, authenticated;
grant execute on function public.claim_vyom_task(integer,text,timestamptz,timestamptz) to service_role;
grant execute on function public.heartbeat_vyom_task(integer,text,integer,timestamptz) to service_role;
grant execute on function public.release_vyom_task(integer,text,text,timestamptz) to service_role;
grant execute on function public.fail_vyom_task(integer,text,text,timestamptz) to service_role;
grant execute on function public.record_vyom_task_verification(integer,text,jsonb,timestamptz) to service_role;
grant execute on function public.complete_vyom_task(integer,text,uuid,text,timestamptz) to service_role;
grant execute on function public.recover_stale_vyom_tasks(timestamptz) to service_role;
 then
    raise exception 'Invalid Vyom task claim';
  end if;
  select * into v_task from public.tasks where id=p_task_id for update;
  if not found then return jsonb_build_object('claimed',false,'reason','task_not_found'); end if;
  if v_task.status='running' and v_task.agent_name='Vyom' and v_task.claimed_agent_id is null
     and v_task.lease_token=p_lease_token and v_task.lease_expires_at>p_now
     and v_task.vyom_source_revision=p_source_revision
     and coalesce(v_task.updated_at, v_task.created_at)=p_source_revision then
    return jsonb_build_object('claimed',true,'task',to_jsonb(v_task),'duplicate',true);
  end if;
  if v_task.status<>'queued' or v_task.assigned_agent_id is not null then
    return jsonb_build_object('claimed',false,'reason','task_not_eligible');
  end if;
  update public.tasks set status='running',progress=10,started_at=p_now,completed_at=null,error=null,result=null,
    attempts=coalesce(attempts,0)+1,agent_name='Vyom',claimed_agent_id=null,
    lease_expires_at=p_now+interval '10 minutes',lease_token=p_lease_token,vyom_source_revision=p_source_revision
    where id=p_task_id and status='queued' and assigned_agent_id is null
      and company_id is distinct from 16
      and team_id is distinct from '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9'::uuid
      and coalesce(updated_at, created_at) = p_source_revision
    returning * into v_task;
  if not found then return jsonb_build_object('claimed',false,'reason','task_not_eligible'); end if;
  return jsonb_build_object('claimed',true,'task',to_jsonb(v_task),'duplicate',false);
end $;

create or replace function public.heartbeat_vyom_task(p_task_id integer,p_lease_token text,p_progress integer,p_now timestamptz)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.tasks set lease_expires_at=p_now+interval '10 minutes',
    progress=greatest(progress,least(90,greatest(10,coalesce(p_progress,10)))),updated_at=p_now
    where id=p_task_id and status='running' and agent_name='Vyom' and claimed_agent_id is null
      and lease_token=p_lease_token and lease_expires_at>p_now;
  return found;
end $$;

create or replace function public.release_vyom_task(p_task_id integer,p_lease_token text,p_reason text,p_now timestamptz)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.tasks set status='queued',progress=0,started_at=null,completed_at=null,claimed_agent_id=null,
    lease_expires_at=null,lease_token=null,agent_name='Vyom',error=left(coalesce(p_reason,'Vyom released task'),500),updated_at=p_now
    where id=p_task_id and status='running' and agent_name='Vyom' and claimed_agent_id is null
      and lease_token=p_lease_token and lease_expires_at>p_now;
  return found;
end $$;

create or replace function public.fail_vyom_task(p_task_id integer,p_lease_token text,p_reason text,p_now timestamptz)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.tasks set status='error',progress=0,completed_at=p_now,claimed_agent_id=null,
    lease_expires_at=null,lease_token=null,agent_name='Vyom',error=left(coalesce(p_reason,'Vyom execution failed'),500),updated_at=p_now
    where id=p_task_id and status='running' and agent_name='Vyom' and claimed_agent_id is null and lease_token=p_lease_token;
  return found;
end $$;

create or replace function public.record_vyom_task_verification(p_task_id integer,p_lease_token text,p_evidence jsonb,p_now timestamptz)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, autopolis_private as $$
declare v_total integer; v_failed integer; v_status text; v_id uuid;
begin
  if jsonb_typeof(p_evidence)<>'object' or jsonb_typeof(p_evidence->'checks')<>'array' then
    raise exception 'Verification evidence must contain a checks array';
  end if;
  update public.tasks set updated_at=p_now
    where id=p_task_id and status='running' and agent_name='Vyom' and claimed_agent_id is null
      and lease_token=p_lease_token and lease_expires_at>p_now;
  if not found then raise exception 'Vyom task lease is no longer active'; end if;
  select count(*) into v_total from jsonb_array_elements(p_evidence->'checks');
  select count(*) into v_failed from jsonb_array_elements(p_evidence->'checks') item where item->>'passed' is distinct from 'true';
  v_status := case when p_evidence->>'passed'='true' and v_total>0 and v_failed=0 then 'verified' else 'rejected' end;
  insert into autopolis_private.vyom_task_verifications(task_id,lease_token,status,evidence,created_at)
    values(p_task_id,p_lease_token,v_status,p_evidence,p_now) returning verification_id into v_id;
  return jsonb_build_object('verification_id',v_id,'status',v_status,'checks',v_total,'failed_checks',v_failed);
end $$;

create or replace function public.complete_vyom_task(p_task_id integer,p_lease_token text,p_verification_id uuid,p_result text,p_now timestamptz)
returns boolean language plpgsql security definer set search_path = pg_catalog, public, autopolis_private as $$
begin
  if not exists(select 1 from autopolis_private.vyom_task_verifications v where v.verification_id=p_verification_id
    and v.task_id=p_task_id and v.lease_token=p_lease_token and v.status='verified') then return false; end if;
  update public.tasks set status='done',progress=100,completed_at=p_now,
    result=left(coalesce(p_result,'Completed by Vyom with verified evidence'),5000),error=null,
    claimed_agent_id=null,lease_expires_at=null,lease_token=null,agent_name='Vyom',updated_at=p_now
    where id=p_task_id and status='running' and agent_name='Vyom' and claimed_agent_id is null
      and lease_token=p_lease_token and lease_expires_at>p_now;
  return found;
end $$;

create or replace function public.recover_stale_vyom_tasks(p_now timestamptz)
returns integer language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_count integer;
begin
  update public.tasks set status='error',progress=0,completed_at=p_now,
    error='Vyom lease expired. Inspect saved artifacts and draft PR before retrying.',
    claimed_agent_id=null,lease_expires_at=null,lease_token=null,updated_at=p_now
    where status='running' and agent_name='Vyom' and claimed_agent_id is null
      and lease_expires_at is not null and lease_expires_at<p_now;
  get diagnostics v_count=row_count;
  return v_count;
end $$;

revoke all on function public.claim_vyom_task(integer,text,timestamptz) from public, anon, authenticated;
revoke all on function public.heartbeat_vyom_task(integer,text,integer,timestamptz) from public, anon, authenticated;
revoke all on function public.release_vyom_task(integer,text,text,timestamptz) from public, anon, authenticated;
revoke all on function public.fail_vyom_task(integer,text,text,timestamptz) from public, anon, authenticated;
revoke all on function public.record_vyom_task_verification(integer,text,jsonb,timestamptz) from public, anon, authenticated;
revoke all on function public.complete_vyom_task(integer,text,uuid,text,timestamptz) from public, anon, authenticated;
revoke all on function public.recover_stale_vyom_tasks(timestamptz) from public, anon, authenticated;
grant execute on function public.claim_vyom_task(integer,text,timestamptz) to service_role;
grant execute on function public.heartbeat_vyom_task(integer,text,integer,timestamptz) to service_role;
grant execute on function public.release_vyom_task(integer,text,text,timestamptz) to service_role;
grant execute on function public.fail_vyom_task(integer,text,text,timestamptz) to service_role;
grant execute on function public.record_vyom_task_verification(integer,text,jsonb,timestamptz) to service_role;
grant execute on function public.complete_vyom_task(integer,text,uuid,text,timestamptz) to service_role;
grant execute on function public.recover_stale_vyom_tasks(timestamptz) to service_role;
