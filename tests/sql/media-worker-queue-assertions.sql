-- Exercises queue creation, atomic lease claim, lease ownership and company-scoped status.
do $$
declare
  v_task integer;
  v_job jsonb;
  v_id uuid;
  v_lease uuid;
  v_done boolean;
  v_company jsonb;
  v_asset jsonb;
  v_pending_asset jsonb;
  v_asset_id uuid;
  v_asset_path text;
  v_assets jsonb;
begin
  -- Academy fleet migration deactivates all pre-existing company members; reactivate one fixture worker only for this queue test.
  update public.agent_lifecycle_profiles set lifecycle_status='company',company_id=1 where agent_id=1;
  update public.company_members set is_active=true where agent_id=1 and company_id=1;
  if public.has_pending_media_tool_jobs() then raise exception 'Preflight should be empty before queue insert'; end if;
  insert into public.tasks(company_id,status) values (1,'queued') returning id into v_task;
  select public.create_media_tool_task_asset(v_task,'scene.blend','application/octet-stream',123) into v_asset;
  v_asset_id := (v_asset->>'asset_id')::uuid;
  v_asset_path := v_asset->>'relative_path';
  select public.confirm_media_tool_task_asset(v_task,v_asset_id,123) into v_done;
  if not v_done then raise exception 'Test input asset confirmation failed'; end if;
  select public.create_media_tool_task_asset(v_task,'pending.png','image/png',10) into v_pending_asset;
  select public.get_media_tool_task_assets_for_company(v_task,1) into v_assets;
  if jsonb_array_length(v_assets)<>1 or v_assets->0->>'relative_path'<>v_asset_path then raise exception 'Company task asset list failed'; end if;
  select public.create_media_tool_job(v_task,1,'blender_render','cgi','render attached scene','',array[v_asset_path]::text[],
    '[{"path":"notes.txt","content":"private test source"}]'::jsonb) into v_job;
  v_id := (v_job->>'job_id')::uuid;
  if not public.has_pending_media_tool_jobs() then raise exception 'Preflight did not detect queued media job'; end if;
  select public.claim_media_tool_job('test-worker',1200) into v_job;
  if (v_job->>'id')::uuid <> v_id or v_job->>'status' <> 'running' then
    raise exception 'Queue claim did not return the created job';
  end if;
  v_lease := (v_job->>'lease_token')::uuid;
  select public.get_media_tool_task_assets_for_worker(v_id,v_lease) into v_assets;
  if jsonb_array_length(v_assets)<>1 or v_assets->0->>'relative_path'<>v_asset_path then raise exception 'Worker lease did not include confirmed binary input'; end if;
  select public.get_media_tool_job_for_worker(v_id,v_lease) into v_job;
  if v_job is null or jsonb_array_length(v_job->'project_files') <> 1 then
    raise exception 'Worker lease did not return the private input bundle';
  end if;
  select public.complete_media_tool_job(v_id,v_lease,'succeeded','{"ok":true}'::jsonb,
    jsonb_build_array(jsonb_build_object('object_path','media-tool-jobs/'||v_id::text||'/final/master.mp4','storage_class','archive',
      'retention_class','final','sha256',repeat('a',64),'size_bytes',10,'mime_type','video/mp4',
      'archive_receipt',jsonb_build_object('verified',true,'uri','https://archive.example.test/master.mp4',
        'source_sha256',repeat('a',64),'archive_sha256',repeat('a',64),'source_size_bytes',10,'archive_size_bytes',10,'verified_at',now()))),
    '{"sandbox_network":"disabled"}'::jsonb,null) into v_done;
  if not v_done then raise exception 'Lease-owned completion was rejected'; end if;
  if (select count(*) from autopolis_private.media_archive_receipts where job_id=v_id and company_id=1 and sha256=repeat('a',64) and size_bytes=10)<>1 then raise exception 'Verified archive receipt was not persisted'; end if;
  select public.get_media_tool_job_for_company(v_id,v_task,1) into v_company;
  if v_company->>'status' <> 'succeeded' then raise exception 'Company job status not visible to owning task'; end if;
  if (select project_files from autopolis_private.media_tool_jobs where id=v_id)<>'[]'::jsonb then raise exception 'Completed job retained private project source'; end if;
  if (select input_paths from autopolis_private.media_tool_jobs where id=v_id)<>'{}'::text[] then raise exception 'Completed job retained private input paths'; end if;
  if public.has_pending_media_tool_jobs() then raise exception 'Preflight should be empty after job completion'; end if;
  if public.get_media_tool_job_for_company(v_id,v_task,2) is not null then
    raise exception 'Job status leaked to another company';
  end if;
  raise notice 'MEDIA_TOOL_QUEUE_SQL_PASS job=%',v_id;
end $$;
