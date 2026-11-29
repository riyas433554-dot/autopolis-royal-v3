create schema if not exists autopolis_private;
revoke all on schema autopolis_private from public, anon, authenticated;
grant usage on schema autopolis_private to service_role;

-- GitHub-hosted ephemeral media worker queue. Private project files and job leases stay in the private schema.
create table if not exists autopolis_private.media_tool_jobs (
  id uuid primary key default gen_random_uuid(),
  task_id integer not null references public.tasks(id) on delete cascade,
  company_id integer not null,
  action text not null,
  feature text not null,
  request text not null,
  project_path text not null default '',
  input_paths text[] not null default '{}',
  project_files jsonb not null default '[]'::jsonb,
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed')),
  attempt_count integer not null default 0,
  lease_token uuid,
  lease_expires_at timestamptz,
  result jsonb,
  artifacts jsonb not null default '[]'::jsonb,
  receipt jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists media_tool_jobs_claim_idx
  on autopolis_private.media_tool_jobs(status,created_at) where status in ('queued','running');
revoke all on table autopolis_private.media_tool_jobs from public, anon, authenticated;
grant select,insert,update on table autopolis_private.media_tool_jobs to service_role;

create or replace function public.create_media_tool_job(
  p_task_id integer,p_company_id integer,p_action text,p_feature text,p_request text,
  p_project_path text,p_input_paths text[],p_project_files jsonb
) returns jsonb language plpgsql security definer set search_path=pg_catalog,autopolis_private as $$
declare v_id uuid; v_files integer; v_bytes bigint;
begin
  if not exists (
    select 1 from public.tasks t
    join public.agent_lifecycle_profiles p on p.company_id=t.company_id and p.lifecycle_status='company'
    join public.company_members m on m.company_id=p.company_id and m.agent_id=p.agent_id and m.is_active=true
    where t.id=p_task_id and t.company_id=p_company_id
  ) then raise exception 'Company task or active company membership is invalid'; end if;
  if jsonb_typeof(p_project_files) <> 'array' then raise exception 'Project files must be an array'; end if;
  select jsonb_array_length(p_project_files),coalesce(sum(octet_length(x->>'content')),0)
    into v_files,v_bytes from jsonb_array_elements(p_project_files) x;
  if v_files>20 or v_bytes>500000 then raise exception 'Project bundle exceeds 20 files / 500 KB'; end if;
  insert into autopolis_private.media_tool_jobs(task_id,company_id,action,feature,request,project_path,input_paths,project_files)
  values(p_task_id,p_company_id,p_action,p_feature,p_request,coalesce(p_project_path,''),coalesce(p_input_paths,'{}'),p_project_files)
  returning id into v_id;
  return jsonb_build_object('job_id',v_id,'status','queued','worker','github-actions');
end $$;


create or replace function public.has_pending_media_tool_jobs()
returns boolean language sql security definer set search_path=pg_catalog,autopolis_private as $$
  select exists (
    select 1 from autopolis_private.media_tool_jobs
    where attempt_count<3 and (status='queued' or (status='running' and lease_expires_at<now()))
  );
$$;
revoke all on function public.has_pending_media_tool_jobs() from public,anon,authenticated;
grant execute on function public.has_pending_media_tool_jobs() to service_role;

create or replace function public.claim_media_tool_job(p_worker_id text,p_lease_seconds integer default 1200)
returns jsonb language plpgsql security definer set search_path=pg_catalog,autopolis_private as $$
declare v_job autopolis_private.media_tool_jobs;
begin
  if length(coalesce(p_worker_id,''))<1 or length(p_worker_id)>100 then raise exception 'Invalid worker id'; end if;
  update autopolis_private.media_tool_jobs set status='failed',error='Worker lease expired after maximum attempts',
    lease_token=null,lease_expires_at=null,updated_at=now()
  where status='running' and lease_expires_at<now() and attempt_count>=3;
  select * into v_job from autopolis_private.media_tool_jobs
  where attempt_count<3 and (status='queued' or (status='running' and lease_expires_at<now()))
  order by created_at for update skip locked limit 1;
  if not found then return null; end if;
  update autopolis_private.media_tool_jobs set status='running',attempt_count=attempt_count+1,
    lease_token=gen_random_uuid(),lease_expires_at=now()+make_interval(secs=>greatest(60,least(coalesce(p_lease_seconds,1200),3600))),
    updated_at=now()
  where id=v_job.id returning * into v_job;
  return to_jsonb(v_job);
end $$;

create or replace function public.get_media_tool_job_for_worker(p_job_id uuid,p_lease_token uuid)
returns jsonb language sql security definer set search_path=pg_catalog,autopolis_private as $$
  select to_jsonb(j) from autopolis_private.media_tool_jobs j
  where j.id=p_job_id and j.status='running' and j.lease_token=p_lease_token and j.lease_expires_at>now();
$$;

create or replace function public.get_media_tool_job_for_company(p_job_id uuid,p_task_id integer,p_company_id integer)
returns jsonb language sql security definer set search_path=pg_catalog,autopolis_private as $$
  select jsonb_build_object('job_id',j.id,'task_id',j.task_id,'company_id',j.company_id,'status',j.status,
    'result',j.result,'artifacts',j.artifacts,'receipt',j.receipt,'error',j.error,'attempt_count',j.attempt_count)
  from autopolis_private.media_tool_jobs j
  where j.id=p_job_id and j.task_id=p_task_id and j.company_id=p_company_id;
$$;

create or replace function public.complete_media_tool_job(
  p_job_id uuid,p_lease_token uuid,p_status text,p_result jsonb,p_artifacts jsonb,p_receipt jsonb,p_error text
) returns boolean language plpgsql security definer set search_path=pg_catalog,autopolis_private as $$
declare v_count integer;
begin
  if p_status not in ('succeeded','failed') then raise exception 'Invalid terminal media job status'; end if;
  update autopolis_private.media_tool_jobs set status=p_status,result=coalesce(p_result,'{}'::jsonb),
    artifacts=coalesce(p_artifacts,'[]'::jsonb),receipt=p_receipt,error=left(p_error,1000),
    lease_token=null,lease_expires_at=null,updated_at=now()
  where id=p_job_id and status='running' and lease_token=p_lease_token;
  get diagnostics v_count=row_count;
  return v_count=1;
end $$;

revoke all on function public.create_media_tool_job(integer,integer,text,text,text,text,text[],jsonb) from public,anon,authenticated;
revoke all on function public.claim_media_tool_job(text,integer) from public,anon,authenticated;
revoke all on function public.get_media_tool_job_for_worker(uuid,uuid) from public,anon,authenticated;
revoke all on function public.get_media_tool_job_for_company(uuid,integer,integer) from public,anon,authenticated;
revoke all on function public.complete_media_tool_job(uuid,uuid,text,jsonb,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.create_media_tool_job(integer,integer,text,text,text,text,text[],jsonb) to service_role;
grant execute on function public.claim_media_tool_job(text,integer) to service_role;
grant execute on function public.get_media_tool_job_for_worker(uuid,uuid) to service_role;
grant execute on function public.get_media_tool_job_for_company(uuid,integer,integer) to service_role;
grant execute on function public.complete_media_tool_job(uuid,uuid,text,jsonb,jsonb,jsonb,text) to service_role;
