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
revoke all on function public.get_media_tool_task_assets_for_worker(uuid,uuid) from public,anon,authenticated;
grant execute on function public.get_media_tool_task_assets_for_worker(uuid,uuid) to service_role;