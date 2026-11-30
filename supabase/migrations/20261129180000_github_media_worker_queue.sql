-- Private Storage buckets for worker output artifacts and owner-attached media inputs.
-- Hosted Supabase has storage.buckets; minimal local PostgreSQL CI may not install Storage.
-- Keep both buckets private; access is via short-lived signed URLs generated server-side.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    execute $bucket$
      insert into storage.buckets (id, name, public, file_size_limit)
      values
        ('autopolis-media-tool-artifacts', 'autopolis-media-tool-artifacts', false, 10485760),
        ('autopolis-media-tool-inputs', 'autopolis-media-tool-inputs', false, 52428800)
      on conflict (id) do update set public=false,file_size_limit=excluded.file_size_limit
    $bucket$;
  end if;
end
$$;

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
create table if not exists autopolis_private.media_tool_egress_usage (
  usage_month date primary key,
  reserved_bytes bigint not null default 0 check (reserved_bytes>=0)
);
create table if not exists autopolis_private.media_tool_egress_reservations (
  job_id uuid not null references autopolis_private.media_tool_jobs(id) on delete cascade,
  attempt_count integer not null,
  usage_month date not null,
  reserved_bytes bigint not null check (reserved_bytes between 1 and 52428800),
  created_at timestamptz not null default now(),
  primary key(job_id,attempt_count,usage_month)
);
revoke all on table autopolis_private.media_tool_egress_usage from public,anon,authenticated;
revoke all on table autopolis_private.media_tool_egress_reservations from public,anon,authenticated;
grant select,insert,update on table autopolis_private.media_tool_egress_usage to service_role;
grant select,insert,update,delete on table autopolis_private.media_tool_egress_reservations to service_role;
create index if not exists media_tool_jobs_claim_idx
  on autopolis_private.media_tool_jobs(status,created_at) where status in ('queued','running');
revoke all on table autopolis_private.media_tool_jobs from public, anon, authenticated;
grant select,insert,update on table autopolis_private.media_tool_jobs to service_role;

create table if not exists autopolis_private.media_archive_receipts (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null,
  task_id integer not null,
  company_id integer not null,
  object_key text not null,
  object_uri text not null,
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  size_bytes bigint not null check (size_bytes>0),
  mime_type text not null,
  verified_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique(job_id,object_key)
);
create index if not exists media_archive_receipts_company_task_idx
  on autopolis_private.media_archive_receipts(company_id,task_id,created_at desc);
revoke all on table autopolis_private.media_archive_receipts from public,anon,authenticated;
grant select,insert,update on table autopolis_private.media_archive_receipts to service_role;

create table if not exists autopolis_private.media_tool_task_assets (
  id uuid primary key default gen_random_uuid(),
  task_id integer not null references public.tasks(id) on delete cascade,
  company_id integer not null,
  file_name text not null,
  relative_path text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes between 1 and 52428800),
  object_path text not null unique,
  uploaded_at timestamptz,
  created_at timestamptz not null default now(),
  unique(task_id,id)
);
create index if not exists media_tool_task_assets_task_idx
  on autopolis_private.media_tool_task_assets(task_id,created_at);
revoke all on table autopolis_private.media_tool_task_assets from public,anon,authenticated;
grant select,insert,update on table autopolis_private.media_tool_task_assets to service_role;

create or replace function public.create_media_tool_task_asset(
  p_task_id integer,p_file_name text,p_mime_type text,p_size_bytes bigint
) returns jsonb language plpgsql security definer set search_path=pg_catalog,autopolis_private as $$
declare v_company integer; v_count integer; v_total bigint; v_global bigint; v_id uuid; v_relative text; v_object text;
begin
  if p_file_name is null or length(p_file_name)>120 or p_file_name !~ '^[A-Za-z0-9][A-Za-z0-9._ -]{0,119}$'
     or position('..' in p_file_name)>0 or p_file_name like '.%' then raise exception 'Invalid media asset filename'; end if;
  if p_size_bytes is null or p_size_bytes<1 or p_size_bytes>52428800 then raise exception 'Media input must be <= 50 MB'; end if;
  select company_id into v_company from public.tasks where id=p_task_id and company_id is not null;
  if not found then raise exception 'Media input requires an existing company task'; end if;
  perform pg_advisory_xact_lock(2026113002);
  select count(*),coalesce(sum(size_bytes),0) into v_count,v_total from autopolis_private.media_tool_task_assets where task_id=p_task_id;
  if v_count>=10 or v_total+p_size_bytes>52428800 then raise exception 'Task media inputs exceed 10 files / 50 MB'; end if;
  select coalesce(sum(size_bytes),0) into v_global from autopolis_private.media_tool_task_assets;
  if v_global+p_size_bytes>419430400 then raise exception 'Global media input storage budget reached (400 MB)'; end if;
  v_id:=gen_random_uuid();
  v_relative:='assets/'||v_id::text||'/'||p_file_name;
  v_object:='media-inputs/task-'||p_task_id::text||'/'||v_id::text||'/'||p_file_name;
  insert into autopolis_private.media_tool_task_assets(id,task_id,company_id,file_name,relative_path,mime_type,size_bytes,object_path)
    values(v_id,p_task_id,v_company,p_file_name,v_relative,p_mime_type,p_size_bytes,v_object);
  return jsonb_build_object('asset_id',v_id,'task_id',p_task_id,'company_id',v_company,'file_name',p_file_name,
    'relative_path',v_relative,'object_path',v_object,'mime_type',p_mime_type,'size_bytes',p_size_bytes,'uploaded',false);
end $$;

create or replace function public.get_media_tool_task_asset_for_owner(p_task_id integer,p_asset_id uuid)
returns jsonb language sql security definer set search_path=pg_catalog,autopolis_private as $$
  select to_jsonb(a) from autopolis_private.media_tool_task_assets a
  where a.task_id=p_task_id and a.id=p_asset_id;
$$;

create or replace function public.confirm_media_tool_task_asset(p_task_id integer,p_asset_id uuid,p_size_bytes bigint)
returns boolean language plpgsql security definer set search_path=pg_catalog,autopolis_private as $$
declare v_count integer;
begin
  update autopolis_private.media_tool_task_assets set uploaded_at=now()
  where task_id=p_task_id and id=p_asset_id and size_bytes=p_size_bytes;
  get diagnostics v_count=row_count;
  return v_count=1;
end $$;

create or replace function public.get_media_tool_task_assets_for_company(p_task_id integer,p_company_id integer)
returns jsonb language sql security definer set search_path=pg_catalog,autopolis_private as $$
  select coalesce(jsonb_agg(jsonb_build_object('asset_id',a.id,'file_name',a.file_name,'relative_path',a.relative_path,
    'mime_type',a.mime_type,'size_bytes',a.size_bytes,'uploaded_at',a.uploaded_at) order by a.created_at),'[]'::jsonb)
  from autopolis_private.media_tool_task_assets a
  where a.task_id=p_task_id and a.company_id=p_company_id and a.uploaded_at is not null;
$$;

create or replace function public.get_media_tool_task_assets_for_worker(p_job_id uuid,p_lease_token uuid)
returns jsonb language sql security definer set search_path=pg_catalog,autopolis_private as $$
  select coalesce(jsonb_agg(jsonb_build_object('asset_id',a.id,'file_name',a.file_name,'relative_path',a.relative_path,
    'object_path',a.object_path,'mime_type',a.mime_type,'size_bytes',a.size_bytes) order by a.created_at),'[]'::jsonb)
  from autopolis_private.media_tool_task_assets a
  join autopolis_private.media_tool_jobs j on j.task_id=a.task_id and j.company_id=a.company_id
  where j.id=p_job_id and j.status='running' and j.lease_token=p_lease_token and j.lease_expires_at>now()
    and a.uploaded_at is not null
    and (j.action like 'godot_%' or j.action like 'blender_%' or j.action in ('game_2d_pipeline','game_3d_pipeline','vfx_pipeline','cgi_render','vfx_composite')
      or (j.action in ('ffmpeg_probe','ffmpeg_transcode') and (cardinality(j.input_paths)=0 or a.relative_path=any(j.input_paths))));
$$;

revoke all on function public.create_media_tool_task_asset(integer,text,text,bigint) from public,anon,authenticated;
revoke all on function public.get_media_tool_task_asset_for_owner(integer,uuid) from public,anon,authenticated;
revoke all on function public.confirm_media_tool_task_asset(integer,uuid,bigint) from public,anon,authenticated;
revoke all on function public.get_media_tool_task_assets_for_company(integer,integer) from public,anon,authenticated;
revoke all on function public.get_media_tool_task_assets_for_worker(uuid,uuid) from public,anon,authenticated;
grant execute on function public.create_media_tool_task_asset(integer,text,text,bigint) to service_role;
grant execute on function public.get_media_tool_task_asset_for_owner(integer,uuid) to service_role;
grant execute on function public.confirm_media_tool_task_asset(integer,uuid,bigint) to service_role;
grant execute on function public.get_media_tool_task_assets_for_company(integer,integer) to service_role;
grant execute on function public.get_media_tool_task_assets_for_worker(uuid,uuid) to service_role;

create or replace function public.create_media_tool_job(
  p_task_id integer,p_company_id integer,p_action text,p_feature text,p_request text,
  p_project_path text,p_input_paths text[],p_project_files jsonb
) returns jsonb language plpgsql security definer set search_path=pg_catalog,autopolis_private as $$
declare v_id uuid; v_files integer; v_bytes bigint; v_global integer; v_company_pending integer; v_output_bytes bigint; v_output_reserved bigint;
begin
  if not exists (
    select 1 from public.tasks t
    join public.agent_lifecycle_profiles p on p.company_id=t.company_id and p.lifecycle_status='company'
    join public.company_members m on m.company_id=p.company_id and m.agent_id=p.agent_id and m.is_active=true
    where t.id=p_task_id and t.company_id=p_company_id
  ) then raise exception 'Company task or active company membership is invalid'; end if;
  perform pg_advisory_xact_lock(2026113001);
  select count(*) into v_global from autopolis_private.media_tool_jobs where status in ('queued','running');
  if v_global>=20 then raise exception 'Global media queue limit reached (20 jobs)'; end if;
  select count(*) into v_company_pending from autopolis_private.media_tool_jobs where company_id=p_company_id and status in ('queued','running');
  if v_company_pending>=3 then raise exception 'Company media queue limit reached (3 jobs)'; end if;
  select coalesce(sum(case when jsonb_typeof(item->'size_bytes')='number' then (item->>'size_bytes')::bigint else 0 end),0)
    into v_output_bytes
    from autopolis_private.media_tool_jobs j
    cross join lateral jsonb_array_elements(case when jsonb_typeof(j.artifacts)='array' then j.artifacts else '[]'::jsonb end) item
    where j.status in ('succeeded','failed') and j.updated_at>now()-interval '48 hours'
    and coalesce(item->>'storage_class','supabase')<>'archive';
  select count(*)*10485760 into v_output_reserved from autopolis_private.media_tool_jobs where status in ('queued','running');
  if v_output_bytes+v_output_reserved+10485760>209715200 then raise exception 'Global media output storage budget reached (200 MB)'; end if;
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
    where (status='queued' and attempt_count<3) or (status='running' and lease_expires_at<now())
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


create or replace function public.reserve_media_tool_egress(p_job_id uuid,p_lease_token uuid,p_bytes bigint)
returns jsonb language plpgsql security definer set search_path=pg_catalog,autopolis_private as $expire$
declare v_month date:=date_trunc('month',now())::date;v_attempt integer;v_existing bigint;v_used bigint;v_found boolean;
begin
 if p_bytes<0 or p_bytes>52428800 then raise exception 'Media input egress reservation must be 0..50 MB'; end if;
 select attempt_count into v_attempt from autopolis_private.media_tool_jobs
 where id=p_job_id and status='running' and lease_token=p_lease_token for update;
 if not found then raise exception 'Media job lease is invalid for egress reservation'; end if;
 if p_bytes=0 then return jsonb_build_object('usage_month',v_month,'reserved_bytes',0); end if;
 perform pg_advisory_xact_lock(2026113003);
 select reserved_bytes into v_existing from autopolis_private.media_tool_egress_reservations
 where job_id=p_job_id and attempt_count=v_attempt and usage_month=v_month;
 v_found:=found;
 if v_found then
   if v_existing<>p_bytes then raise exception 'Egress reservation differs for this job attempt'; end if;
   select reserved_bytes into v_used from autopolis_private.media_tool_egress_usage where usage_month=v_month;
   return jsonb_build_object('usage_month',v_month,'reserved_bytes',v_used,'reservation_bytes',v_existing,'idempotent',true);
 end if;
 insert into autopolis_private.media_tool_egress_usage(usage_month,reserved_bytes) values(v_month,0) on conflict (usage_month) do nothing;
 select reserved_bytes into v_used from autopolis_private.media_tool_egress_usage where usage_month=v_month for update;
 if v_used+p_bytes>4294967296 then raise exception 'Monthly media input egress budget reached (4 GB)'; end if;
 insert into autopolis_private.media_tool_egress_reservations(job_id,attempt_count,usage_month,reserved_bytes)
 values(p_job_id,v_attempt,v_month,p_bytes);
 update autopolis_private.media_tool_egress_usage set reserved_bytes=reserved_bytes+p_bytes where usage_month=v_month;
 return jsonb_build_object('usage_month',v_month,'reserved_bytes',v_used+p_bytes,'reservation_bytes',p_bytes,'idempotent',false);
end $expire$;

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
declare v_count integer;v_task integer;v_company integer;v_item jsonb;v_archive jsonb;
begin
  if p_status not in ('succeeded','failed') then raise exception 'Invalid terminal media job status'; end if;
  update autopolis_private.media_tool_jobs set status=p_status,result=coalesce(p_result,'{}'::jsonb),
    artifacts=coalesce(p_artifacts,'[]'::jsonb),receipt=p_receipt,error=left(p_error,1000),
    project_files='[]'::jsonb,input_paths='{}'::text[],
    lease_token=null,lease_expires_at=null,updated_at=now()
  where id=p_job_id and status='running' and lease_token=p_lease_token;
  get diagnostics v_count=row_count;
  if v_count<>1 then return false; end if;
  select task_id,company_id into v_task,v_company from autopolis_private.media_tool_jobs where id=p_job_id;
  for v_item in select value from jsonb_array_elements(case when jsonb_typeof(p_artifacts)='array' then p_artifacts else '[]'::jsonb end)
    where value->>'storage_class'='archive'
  loop
    v_archive:=v_item->'archive_receipt';
    insert into autopolis_private.media_archive_receipts(job_id,task_id,company_id,object_key,object_uri,sha256,size_bytes,mime_type,verified_at)
    values(p_job_id,v_task,v_company,v_item->>'object_path',v_archive->>'uri',v_item->>'sha256',
      (v_item->>'size_bytes')::bigint,v_item->>'mime_type',(v_archive->>'verified_at')::timestamptz)
    on conflict(job_id,object_key) do update set object_uri=excluded.object_uri,sha256=excluded.sha256,
      size_bytes=excluded.size_bytes,mime_type=excluded.mime_type,verified_at=excluded.verified_at;
  end loop;
  return true;
end $$;


create or replace function public.list_expired_media_tool_storage(p_retention_hours integer default 48)
returns table(bucket text,object_path text,job_id uuid,asset_id uuid)
language sql security definer set search_path=pg_catalog,autopolis_private as $expire$
 with retention as (select make_interval(hours=>greatest(24,least(coalesce(p_retention_hours,48),168))) age)
 select 'autopolis-media-tool-artifacts'::text,item->>'object_path',j.id,null::uuid
 from autopolis_private.media_tool_jobs j
 cross join lateral jsonb_array_elements(case when jsonb_typeof(j.artifacts)='array' then j.artifacts else '[]'::jsonb end) item
 cross join retention r
 where j.status in ('succeeded','failed') and j.updated_at<now()-r.age
 and item->>'object_path' like 'media-tool-jobs/'||j.id::text||'/%'
 and coalesce(item->>'storage_class','supabase')<>'archive'
 and (
   item->>'retention_class'='intermediate'
   or (
     coalesce(item->>'retention_class','final')='final'
     and item->'archive_receipt'->>'verified'='true'
     and item->'archive_receipt'->>'source_sha256' ~* '^[a-f0-9]{64}$'
     and lower(item->'archive_receipt'->>'source_sha256')=lower(item->'archive_receipt'->>'archive_sha256')
     and jsonb_typeof(item->'archive_receipt'->'source_size_bytes')='number'
     and jsonb_typeof(item->'archive_receipt'->'archive_size_bytes')='number'
     and (item->'archive_receipt'->>'source_size_bytes')::numeric>0
     and (item->'archive_receipt'->>'source_size_bytes')::numeric=(item->'archive_receipt'->>'archive_size_bytes')::numeric
     and item->'archive_receipt'->>'uri' like 'https://%'
     and item->'archive_receipt'->>'verified_at' is not null
   )
 )
 union all
 select 'autopolis-media-tool-inputs'::text,a.object_path,null::uuid,a.id
 from autopolis_private.media_tool_task_assets a cross join retention r
 where coalesce(a.uploaded_at,a.created_at)<now()-r.age
 and not exists(select 1 from autopolis_private.media_tool_jobs j where j.task_id=a.task_id and j.company_id=a.company_id and j.status in ('queued','running'));
$expire$;

create or replace function public.mark_expired_media_tool_storage(p_job_ids uuid[],p_asset_ids uuid[],p_object_paths text[] default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,autopolis_private as $expire$
declare v_jobs integer;v_assets integer;
begin
 if p_object_paths is null then
  update autopolis_private.media_tool_jobs set artifacts='[]'::jsonb,
  result=coalesce(result,'{}'::jsonb)||jsonb_build_object('artifact_expired',true,'artifact_expired_at',now(),'message','Private media outputs expired after 48 hours; job receipt retained.'),
  updated_at=now()
  where id=any(coalesce(p_job_ids,'{}'::uuid[])) and status in ('succeeded','failed') and updated_at<now()-interval '48 hours';
 else
  update autopolis_private.media_tool_jobs j set
   artifacts=coalesce((select jsonb_agg(item) from jsonb_array_elements(case when jsonb_typeof(j.artifacts)='array' then j.artifacts else '[]'::jsonb end) item
    where not ((item->>'object_path')=any(coalesce(p_object_paths,'{}'::text[])))), '[]'::jsonb),
   result=coalesce(j.result,'{}'::jsonb)||jsonb_build_object('artifact_expired',true,'artifact_expired_at',now(),'message','Expired intermediate/archive-verified artifacts removed; job receipt retained.'),
   updated_at=now()
  where j.id=any(coalesce(p_job_ids,'{}'::uuid[])) and j.status in ('succeeded','failed')
   and exists(select 1 from jsonb_array_elements(case when jsonb_typeof(j.artifacts)='array' then j.artifacts else '[]'::jsonb end) item
    where (item->>'object_path')=any(coalesce(p_object_paths,'{}'::text[])));
 end if;
 get diagnostics v_jobs=row_count;
 delete from autopolis_private.media_tool_task_assets a where a.id=any(coalesce(p_asset_ids,'{}'::uuid[]))
 and coalesce(a.uploaded_at,a.created_at)<now()-interval '48 hours'
 and not exists(select 1 from autopolis_private.media_tool_jobs j where j.task_id=a.task_id and j.company_id=a.company_id and j.status in ('queued','running'));
 get diagnostics v_assets=row_count;
 return jsonb_build_object('jobs_expired',v_jobs,'inputs_expired',v_assets);
end $expire$;

create or replace function public.prune_media_tool_job_history(p_retention_days integer default 14)
returns integer language plpgsql security definer set search_path=pg_catalog,autopolis_private as $expire$
declare v_deleted integer;
begin
 update autopolis_private.media_tool_jobs set project_files='[]'::jsonb,input_paths='{}'::text[],artifacts='[]'::jsonb
 where status in ('succeeded','failed') and updated_at<now()-make_interval(days=>greatest(7,least(coalesce(p_retention_days,14),30)))
 and (project_files<>'[]'::jsonb or input_paths<>'{}'::text[] or artifacts<>'[]'::jsonb);
 delete from autopolis_private.media_tool_jobs
 where status in ('succeeded','failed') and artifacts='[]'::jsonb
 and updated_at<now()-make_interval(days=>greatest(7,least(coalesce(p_retention_days,14),30)));
 get diagnostics v_deleted=row_count;
 return v_deleted;
end $expire$;
revoke all on function public.reserve_media_tool_egress(uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.reserve_media_tool_egress(uuid,uuid,bigint) to service_role;
revoke all on function public.prune_media_tool_job_history(integer) from public,anon,authenticated;
grant execute on function public.prune_media_tool_job_history(integer) to service_role;
revoke all on function public.list_expired_media_tool_storage(integer) from public,anon,authenticated;
revoke all on function public.mark_expired_media_tool_storage(uuid[],uuid[],text[]) from public,anon,authenticated;
grant execute on function public.list_expired_media_tool_storage(integer) to service_role;
grant execute on function public.mark_expired_media_tool_storage(uuid[],uuid[],text[]) to service_role;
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

      and lower(item->'archive_receipt'->>'source_sha256')=lower(item->'archive_receipt'->>'archive_sha256')
      and jsonb_typeof(item->'archive_receipt'->'source_size_bytes')='number'
      and jsonb_typeof(item->'archive_receipt'->'archive_size_bytes')='number'
      and (item->'archive_receipt'->>'source_size_bytes')::numeric>0
      and (item->'archive_receipt'->>'source_size_bytes')::numeric=(item->'archive_receipt'->>'archive_size_bytes')::numeric
      and item->'archive_receipt'->>'uri' like 'https://%'
      and item->'archive_receipt'->>'verified_at' is not null
    )
  )
 union all
 select 'autopolis-media-tool-inputs'::text,a.object_path,null::uuid,a.id
 from autopolis_private.media_tool_task_assets a cross join retention r
 where coalesce(a.uploaded_at,a.created_at)<now()-r.age
 and not exists(select 1 from autopolis_private.media_tool_jobs j where j.task_id=a.task_id and j.company_id=a.company_id and j.status in ('queued','running'));
$expire$;
create or replace function public.mark_expired_media_tool_storage(p_job_ids uuid[],p_asset_ids uuid[])
returns jsonb language plpgsql security definer set search_path=pg_catalog,autopolis_private as $expire$
declare v_jobs integer;v_assets integer;
begin
 update autopolis_private.media_tool_jobs set artifacts='[]'::jsonb,
 result=coalesce(result,'{}'::jsonb)||jsonb_build_object('artifact_expired',true,'artifact_expired_at',now(),'message','Private media outputs expired after 48 hours; job receipt retained.'),
 updated_at=now()
 where id=any(coalesce(p_job_ids,'{}'::uuid[])) and status in ('succeeded','failed') and updated_at<now()-interval '48 hours';
 get diagnostics v_jobs=row_count;
 delete from autopolis_private.media_tool_task_assets a where a.id=any(coalesce(p_asset_ids,'{}'::uuid[]))
 and coalesce(a.uploaded_at,a.created_at)<now()-interval '48 hours'
 and not exists(select 1 from autopolis_private.media_tool_jobs j where j.task_id=a.task_id and j.company_id=a.company_id and j.status in ('queued','running'));
 get diagnostics v_assets=row_count;
 return jsonb_build_object('jobs_expired',v_jobs,'inputs_expired',v_assets);
end $expire$;

create or replace function public.prune_media_tool_job_history(p_retention_days integer default 14)
returns integer language plpgsql security definer set search_path=pg_catalog,autopolis_private as $expire$
declare v_deleted integer;
begin
 update autopolis_private.media_tool_jobs set project_files='[]'::jsonb,input_paths='{}'::text[]
 where status in ('succeeded','failed') and (project_files<>'[]'::jsonb or input_paths<>'{}'::text[]);
 delete from autopolis_private.media_tool_jobs
 where status in ('succeeded','failed') and artifacts='[]'::jsonb
 and updated_at<now()-make_interval(days=>greatest(7,least(coalesce(p_retention_days,14),30)));
 get diagnostics v_deleted=row_count;
 return v_deleted;
end $expire$;
revoke all on function public.reserve_media_tool_egress(uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.reserve_media_tool_egress(uuid,uuid,bigint) to service_role;
revoke all on function public.prune_media_tool_job_history(integer) from public,anon,authenticated;
grant execute on function public.prune_media_tool_job_history(integer) to service_role;
revoke all on function public.list_expired_media_tool_storage(integer) from public,anon,authenticated;
revoke all on function public.mark_expired_media_tool_storage(uuid[],uuid[]) from public,anon,authenticated;
grant execute on function public.list_expired_media_tool_storage(integer) to service_role;
grant execute on function public.mark_expired_media_tool_storage(uuid[],uuid[]) to service_role;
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
),
  size_bytes bigint not null check (size_bytes>0),
  mime_type text not null,
  verified_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique(job_id,object_key)
);
create index if not exists media_archive_receipts_company_task_idx
  on autopolis_private.media_archive_receipts(company_id,task_id,created_at desc);
revoke all on table autopolis_private.media_archive_receipts from public,anon,authenticated;
grant select,insert,update on table autopolis_private.media_archive_receipts to service_role;


create table if not exists autopolis_private.media_tool_task_assets (
  id uuid primary key default gen_random_uuid(),
  task_id integer not null references public.tasks(id) on delete cascade,
  company_id integer not null,
  file_name text not null,
  relative_path text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes between 1 and 52428800),
  object_path text not null unique,
  uploaded_at timestamptz,
  created_at timestamptz not null default now(),
  unique(task_id,id)
);
create index if not exists media_tool_task_assets_task_idx
  on autopolis_private.media_tool_task_assets(task_id,created_at);
revoke all on table autopolis_private.media_tool_task_assets from public,anon,authenticated;
grant select,insert,update on table autopolis_private.media_tool_task_assets to service_role;

create or replace function public.create_media_tool_task_asset(
  p_task_id integer,p_file_name text,p_mime_type text,p_size_bytes bigint
) returns jsonb language plpgsql security definer set search_path=pg_catalog,autopolis_private as $$
declare v_company integer; v_count integer; v_total bigint; v_global bigint; v_id uuid; v_relative text; v_object text;
begin
  if p_file_name is null or length(p_file_name)>120 or p_file_name !~ '^[A-Za-z0-9][A-Za-z0-9._ -]{0,119}$'
     or position('..' in p_file_name)>0 or p_file_name like '.%' then raise exception 'Invalid media asset filename'; end if;
  if p_size_bytes is null or p_size_bytes<1 or p_size_bytes>52428800 then raise exception 'Media input must be <= 50 MB'; end if;
  select company_id into v_company from public.tasks where id=p_task_id and company_id is not null;
  if not found then raise exception 'Media input requires an existing company task'; end if;
  perform pg_advisory_xact_lock(2026113002);
  select count(*),coalesce(sum(size_bytes),0) into v_count,v_total from autopolis_private.media_tool_task_assets where task_id=p_task_id;
  if v_count>=10 or v_total+p_size_bytes>52428800 then raise exception 'Task media inputs exceed 10 files / 50 MB'; end if;
  select coalesce(sum(size_bytes),0) into v_global from autopolis_private.media_tool_task_assets;
  if v_global+p_size_bytes>419430400 then raise exception 'Global media input storage budget reached (400 MB)'; end if;
  v_id:=gen_random_uuid();
  v_relative:='assets/'||v_id::text||'/'||p_file_name;
  v_object:='media-inputs/task-'||p_task_id::text||'/'||v_id::text||'/'||p_file_name;
  insert into autopolis_private.media_tool_task_assets(id,task_id,company_id,file_name,relative_path,mime_type,size_bytes,object_path)
    values(v_id,p_task_id,v_company,p_file_name,v_relative,p_mime_type,p_size_bytes,v_object);
  return jsonb_build_object('asset_id',v_id,'task_id',p_task_id,'company_id',v_company,'file_name',p_file_name,
    'relative_path',v_relative,'object_path',v_object,'mime_type',p_mime_type,'size_bytes',p_size_bytes,'uploaded',false);
end $$;

create or replace function public.get_media_tool_task_asset_for_owner(p_task_id integer,p_asset_id uuid)
returns jsonb language sql security definer set search_path=pg_catalog,autopolis_private as $$
  select to_jsonb(a) from autopolis_private.media_tool_task_assets a
  where a.task_id=p_task_id and a.id=p_asset_id;
$$;

create or replace function public.confirm_media_tool_task_asset(p_task_id integer,p_asset_id uuid,p_size_bytes bigint)
returns boolean language plpgsql security definer set search_path=pg_catalog,autopolis_private as $$
declare v_count integer;
begin
  update autopolis_private.media_tool_task_assets set uploaded_at=now()
  where task_id=p_task_id and id=p_asset_id and size_bytes=p_size_bytes;
  get diagnostics v_count=row_count;
  return v_count=1;
end $$;

create or replace function public.get_media_tool_task_assets_for_company(p_task_id integer,p_company_id integer)
returns jsonb language sql security definer set search_path=pg_catalog,autopolis_private as $$
  select coalesce(jsonb_agg(jsonb_build_object('asset_id',a.id,'file_name',a.file_name,'relative_path',a.relative_path,
    'mime_type',a.mime_type,'size_bytes',a.size_bytes,'uploaded_at',a.uploaded_at) order by a.created_at),'[]'::jsonb)
  from autopolis_private.media_tool_task_assets a
  where a.task_id=p_task_id and a.company_id=p_company_id and a.uploaded_at is not null;
$$;

create or replace function public.get_media_tool_task_assets_for_worker(p_job_id uuid,p_lease_token uuid)
returns jsonb language sql security definer set search_path=pg_catalog,autopolis_private as $$
  select coalesce(jsonb_agg(jsonb_build_object('asset_id',a.id,'file_name',a.file_name,'relative_path',a.relative_path,
    'object_path',a.object_path,'mime_type',a.mime_type,'size_bytes',a.size_bytes) order by a.created_at),'[]'::jsonb)
  from autopolis_private.media_tool_task_assets a
  join autopolis_private.media_tool_jobs j on j.task_id=a.task_id and j.company_id=a.company_id
  where j.id=p_job_id and j.status='running' and j.lease_token=p_lease_token and j.lease_expires_at>now()
    and a.uploaded_at is not null
    and (j.action like 'godot_%' or j.action like 'blender_%' or j.action in ('game_2d_pipeline','game_3d_pipeline','vfx_pipeline','cgi_render','vfx_composite')
      or (j.action in ('ffmpeg_probe','ffmpeg_transcode') and (cardinality(j.input_paths)=0 or a.relative_path=any(j.input_paths))));
$$;

revoke all on function public.create_media_tool_task_asset(integer,text,text,bigint) from public,anon,authenticated;
revoke all on function public.get_media_tool_task_asset_for_owner(integer,uuid) from public,anon,authenticated;
revoke all on function public.confirm_media_tool_task_asset(integer,uuid,bigint) from public,anon,authenticated;
revoke all on function public.get_media_tool_task_assets_for_company(integer,integer) from public,anon,authenticated;
revoke all on function public.get_media_tool_task_assets_for_worker(uuid,uuid) from public,anon,authenticated;
grant execute on function public.create_media_tool_task_asset(integer,text,text,bigint) to service_role;
grant execute on function public.get_media_tool_task_asset_for_owner(integer,uuid) to service_role;
grant execute on function public.confirm_media_tool_task_asset(integer,uuid,bigint) to service_role;
grant execute on function public.get_media_tool_task_assets_for_company(integer,integer) to service_role;
grant execute on function public.get_media_tool_task_assets_for_worker(uuid,uuid) to service_role;

create or replace function public.create_media_tool_job(
  p_task_id integer,p_company_id integer,p_action text,p_feature text,p_request text,
  p_project_path text,p_input_paths text[],p_project_files jsonb
) returns jsonb language plpgsql security definer set search_path=pg_catalog,autopolis_private as $$
declare v_id uuid; v_files integer; v_bytes bigint; v_global integer; v_company_pending integer; v_output_bytes bigint; v_output_reserved bigint;
begin
  if not exists (
    select 1 from public.tasks t
    join public.agent_lifecycle_profiles p on p.company_id=t.company_id and p.lifecycle_status='company'
    join public.company_members m on m.company_id=p.company_id and m.agent_id=p.agent_id and m.is_active=true
    where t.id=p_task_id and t.company_id=p_company_id
  ) then raise exception 'Company task or active company membership is invalid'; end if;
  perform pg_advisory_xact_lock(2026113001);
  select count(*) into v_global from autopolis_private.media_tool_jobs where status in ('queued','running');
  if v_global>=20 then raise exception 'Global media queue limit reached (20 jobs)'; end if;
  select count(*) into v_company_pending from autopolis_private.media_tool_jobs where company_id=p_company_id and status in ('queued','running');
  if v_company_pending>=3 then raise exception 'Company media queue limit reached (3 jobs)'; end if;
  select coalesce(sum(case when jsonb_typeof(item->'size_bytes')='number' then (item->>'size_bytes')::bigint else 0 end),0)
    into v_output_bytes
    from autopolis_private.media_tool_jobs j
    cross join lateral jsonb_array_elements(case when jsonb_typeof(j.artifacts)='array' then j.artifacts else '[]'::jsonb end) item
    where j.status in ('succeeded','failed') and j.updated_at>now()-interval '48 hours'
    and coalesce(item->>'storage_class','supabase')<>'archive';
  select count(*)*10485760 into v_output_reserved from autopolis_private.media_tool_jobs where status in ('queued','running');
  if v_output_bytes+v_output_reserved+10485760>209715200 then raise exception 'Global media output storage budget reached (200 MB)'; end if;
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
    where (status='queued' and attempt_count<3) or (status='running' and lease_expires_at<now())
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


create or replace function public.reserve_media_tool_egress(p_job_id uuid,p_lease_token uuid,p_bytes bigint)
returns jsonb language plpgsql security definer set search_path=pg_catalog,autopolis_private as $expire$
declare v_month date:=date_trunc('month',now())::date;v_attempt integer;v_existing bigint;v_used bigint;v_found boolean;
begin
 if p_bytes<0 or p_bytes>52428800 then raise exception 'Media input egress reservation must be 0..50 MB'; end if;
 select attempt_count into v_attempt from autopolis_private.media_tool_jobs
 where id=p_job_id and status='running' and lease_token=p_lease_token for update;
 if not found then raise exception 'Media job lease is invalid for egress reservation'; end if;
 if p_bytes=0 then return jsonb_build_object('usage_month',v_month,'reserved_bytes',0); end if;
 perform pg_advisory_xact_lock(2026113003);
 select reserved_bytes into v_existing from autopolis_private.media_tool_egress_reservations
 where job_id=p_job_id and attempt_count=v_attempt and usage_month=v_month;
 v_found:=found;
 if v_found then
   if v_existing<>p_bytes then raise exception 'Egress reservation differs for this job attempt'; end if;
   select reserved_bytes into v_used from autopolis_private.media_tool_egress_usage where usage_month=v_month;
   return jsonb_build_object('usage_month',v_month,'reserved_bytes',v_used,'reservation_bytes',v_existing,'idempotent',true);
 end if;
 insert into autopolis_private.media_tool_egress_usage(usage_month,reserved_bytes) values(v_month,0) on conflict (usage_month) do nothing;
 select reserved_bytes into v_used from autopolis_private.media_tool_egress_usage where usage_month=v_month for update;
 if v_used+p_bytes>4294967296 then raise exception 'Monthly media input egress budget reached (4 GB)'; end if;
 insert into autopolis_private.media_tool_egress_reservations(job_id,attempt_count,usage_month,reserved_bytes)
 values(p_job_id,v_attempt,v_month,p_bytes);
 update autopolis_private.media_tool_egress_usage set reserved_bytes=reserved_bytes+p_bytes where usage_month=v_month;
 return jsonb_build_object('usage_month',v_month,'reserved_bytes',v_used+p_bytes,'reservation_bytes',p_bytes,'idempotent',false);
end $expire$;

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
    project_files='[]'::jsonb,input_paths='{}'::text[],
    lease_token=null,lease_expires_at=null,updated_at=now()
  where id=p_job_id and status='running' and lease_token=p_lease_token;
  get diagnostics v_count=row_count;
  return v_count=1;
end $$;


create or replace function public.list_expired_media_tool_storage(p_retention_hours integer default 48)
returns table(bucket text,object_path text,job_id uuid,asset_id uuid)
language sql security definer set search_path=pg_catalog,autopolis_private as $expire$
 with retention as (select make_interval(hours=>greatest(24,least(coalesce(p_retention_hours,48),168))) age)
 select 'autopolis-media-tool-artifacts'::text,item->>'object_path',j.id,null::uuid
 from autopolis_private.media_tool_jobs j
 cross join lateral jsonb_array_elements(case when jsonb_typeof(j.artifacts)='array' then j.artifacts else '[]'::jsonb end) item
 cross join retention r
 where j.status in ('succeeded','failed') and j.updated_at<now()-r.age
 and item->>'object_path' like 'media-tool-jobs/'||j.id::text||'/%'
 and coalesce(item->>'storage_class','supabase')<>'archive'
 and (
   item->>'retention_class'='intermediate'
   or (
     coalesce(item->>'retention_class','final')='final'
     and item->'archive_receipt'->>'verified'='true'
     and item->'archive_receipt'->>'source_sha256' ~* '^[a-f0-9]{64}$'
     and lower(item->'archive_receipt'->>'source_sha256')=lower(item->'archive_receipt'->>'archive_sha256')
     and jsonb_typeof(item->'archive_receipt'->'source_size_bytes')='number'
     and jsonb_typeof(item->'archive_receipt'->'archive_size_bytes')='number'
     and (item->'archive_receipt'->>'source_size_bytes')::numeric>0
     and (item->'archive_receipt'->>'source_size_bytes')::numeric=(item->'archive_receipt'->>'archive_size_bytes')::numeric
     and item->'archive_receipt'->>'uri' like 'https://%'
     and item->'archive_receipt'->>'verified_at' is not null
   )
 )
 union all
 select 'autopolis-media-tool-inputs'::text,a.object_path,null::uuid,a.id
 from autopolis_private.media_tool_task_assets a cross join retention r
 where coalesce(a.uploaded_at,a.created_at)<now()-r.age
 and not exists(select 1 from autopolis_private.media_tool_jobs j where j.task_id=a.task_id and j.company_id=a.company_id and j.status in ('queued','running'));
$expire$;

create or replace function public.mark_expired_media_tool_storage(p_job_ids uuid[],p_asset_ids uuid[],p_object_paths text[] default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,autopolis_private as $expire$
declare v_jobs integer;v_assets integer;
begin
 if p_object_paths is null then
  update autopolis_private.media_tool_jobs set artifacts='[]'::jsonb,
  result=coalesce(result,'{}'::jsonb)||jsonb_build_object('artifact_expired',true,'artifact_expired_at',now(),'message','Private media outputs expired after 48 hours; job receipt retained.'),
  updated_at=now()
  where id=any(coalesce(p_job_ids,'{}'::uuid[])) and status in ('succeeded','failed') and updated_at<now()-interval '48 hours';
 else
  update autopolis_private.media_tool_jobs j set
   artifacts=coalesce((select jsonb_agg(item) from jsonb_array_elements(case when jsonb_typeof(j.artifacts)='array' then j.artifacts else '[]'::jsonb end) item
    where not ((item->>'object_path')=any(coalesce(p_object_paths,'{}'::text[])))), '[]'::jsonb),
   result=coalesce(j.result,'{}'::jsonb)||jsonb_build_object('artifact_expired',true,'artifact_expired_at',now(),'message','Expired intermediate/archive-verified artifacts removed; job receipt retained.'),
   updated_at=now()
  where j.id=any(coalesce(p_job_ids,'{}'::uuid[])) and j.status in ('succeeded','failed')
   and exists(select 1 from jsonb_array_elements(case when jsonb_typeof(j.artifacts)='array' then j.artifacts else '[]'::jsonb end) item
    where (item->>'object_path')=any(coalesce(p_object_paths,'{}'::text[])));
 end if;
 get diagnostics v_jobs=row_count;
 delete from autopolis_private.media_tool_task_assets a where a.id=any(coalesce(p_asset_ids,'{}'::uuid[]))
 and coalesce(a.uploaded_at,a.created_at)<now()-interval '48 hours'
 and not exists(select 1 from autopolis_private.media_tool_jobs j where j.task_id=a.task_id and j.company_id=a.company_id and j.status in ('queued','running'));
 get diagnostics v_assets=row_count;
 return jsonb_build_object('jobs_expired',v_jobs,'inputs_expired',v_assets);
end $expire$;

create or replace function public.prune_media_tool_job_history(p_retention_days integer default 14)
returns integer language plpgsql security definer set search_path=pg_catalog,autopolis_private as $expire$
declare v_deleted integer;
begin
 update autopolis_private.media_tool_jobs set project_files='[]'::jsonb,input_paths='{}'::text[]
 where status in ('succeeded','failed') and (project_files<>'[]'::jsonb or input_paths<>'{}'::text[]);
 delete from autopolis_private.media_tool_jobs
 where status in ('succeeded','failed') and artifacts='[]'::jsonb
 and updated_at<now()-make_interval(days=>greatest(7,least(coalesce(p_retention_days,14),30)));
 get diagnostics v_deleted=row_count;
 return v_deleted;
end $expire$;
revoke all on function public.reserve_media_tool_egress(uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.reserve_media_tool_egress(uuid,uuid,bigint) to service_role;
revoke all on function public.prune_media_tool_job_history(integer) from public,anon,authenticated;
grant execute on function public.prune_media_tool_job_history(integer) to service_role;
revoke all on function public.list_expired_media_tool_storage(integer) from public,anon,authenticated;
revoke all on function public.mark_expired_media_tool_storage(uuid[],uuid[],text[]) from public,anon,authenticated;
grant execute on function public.list_expired_media_tool_storage(integer) to service_role;
grant execute on function public.mark_expired_media_tool_storage(uuid[],uuid[],text[]) to service_role;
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

      and lower(item->'archive_receipt'->>'source_sha256')=lower(item->'archive_receipt'->>'archive_sha256')
      and jsonb_typeof(item->'archive_receipt'->'source_size_bytes')='number'
      and jsonb_typeof(item->'archive_receipt'->'archive_size_bytes')='number'
      and (item->'archive_receipt'->>'source_size_bytes')::numeric>0
      and (item->'archive_receipt'->>'source_size_bytes')::numeric=(item->'archive_receipt'->>'archive_size_bytes')::numeric
      and item->'archive_receipt'->>'uri' like 'https://%'
      and item->'archive_receipt'->>'verified_at' is not null
    )
  )
 union all
 select 'autopolis-media-tool-inputs'::text,a.object_path,null::uuid,a.id
 from autopolis_private.media_tool_task_assets a cross join retention r
 where coalesce(a.uploaded_at,a.created_at)<now()-r.age
 and not exists(select 1 from autopolis_private.media_tool_jobs j where j.task_id=a.task_id and j.company_id=a.company_id and j.status in ('queued','running'));
$expire$;
create or replace function public.mark_expired_media_tool_storage(p_job_ids uuid[],p_asset_ids uuid[])
returns jsonb language plpgsql security definer set search_path=pg_catalog,autopolis_private as $expire$
declare v_jobs integer;v_assets integer;
begin
 update autopolis_private.media_tool_jobs set artifacts='[]'::jsonb,
 result=coalesce(result,'{}'::jsonb)||jsonb_build_object('artifact_expired',true,'artifact_expired_at',now(),'message','Private media outputs expired after 48 hours; job receipt retained.'),
 updated_at=now()
 where id=any(coalesce(p_job_ids,'{}'::uuid[])) and status in ('succeeded','failed') and updated_at<now()-interval '48 hours';
 get diagnostics v_jobs=row_count;
 delete from autopolis_private.media_tool_task_assets a where a.id=any(coalesce(p_asset_ids,'{}'::uuid[]))
 and coalesce(a.uploaded_at,a.created_at)<now()-interval '48 hours'
 and not exists(select 1 from autopolis_private.media_tool_jobs j where j.task_id=a.task_id and j.company_id=a.company_id and j.status in ('queued','running'));
 get diagnostics v_assets=row_count;
 return jsonb_build_object('jobs_expired',v_jobs,'inputs_expired',v_assets);
end $expire$;

create or replace function public.prune_media_tool_job_history(p_retention_days integer default 14)
returns integer language plpgsql security definer set search_path=pg_catalog,autopolis_private as $expire$
declare v_deleted integer;
begin
 update autopolis_private.media_tool_jobs set project_files='[]'::jsonb,input_paths='{}'::text[]
 where status in ('succeeded','failed') and (project_files<>'[]'::jsonb or input_paths<>'{}'::text[]);
 delete from autopolis_private.media_tool_jobs
 where status in ('succeeded','failed') and artifacts='[]'::jsonb
 and updated_at<now()-make_interval(days=>greatest(7,least(coalesce(p_retention_days,14),30)));
 get diagnostics v_deleted=row_count;
 return v_deleted;
end $expire$;
revoke all on function public.reserve_media_tool_egress(uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.reserve_media_tool_egress(uuid,uuid,bigint) to service_role;
revoke all on function public.prune_media_tool_job_history(integer) from public,anon,authenticated;
grant execute on function public.prune_media_tool_job_history(integer) to service_role;
revoke all on function public.list_expired_media_tool_storage(integer) from public,anon,authenticated;
revoke all on function public.mark_expired_media_tool_storage(uuid[],uuid[]) from public,anon,authenticated;
grant execute on function public.list_expired_media_tool_storage(integer) to service_role;
grant execute on function public.mark_expired_media_tool_storage(uuid[],uuid[]) to service_role;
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
