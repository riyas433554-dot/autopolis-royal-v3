-- Disposable PostgreSQL assertions for queue and private-storage budgets.
do $$
declare tasks integer[]:='{}'::integer[];t integer;j jsonb;jid uuid;asset jsonb;aid uuid;pending_id uuid;expired integer;i integer;n integer;failed boolean;started timestamptz:=now();
begin
 update public.agent_lifecycle_profiles set lifecycle_status='company',company_id=agent_id where agent_id between 1 and 8;
 update public.company_members set is_active=true where agent_id between 1 and 8;
 for i in 1..8 loop insert into public.tasks(company_id,status) values(i,'queued') returning id into t;tasks:=array_append(tasks,t);end loop;
 for n in 1..3 loop perform public.create_media_tool_job(tasks[1],1,'sfx_generate','audio','test','',array[]::text[],'[]'::jsonb);end loop;
 failed:=false;begin perform public.create_media_tool_job(tasks[1],1,'sfx_generate','audio','cap','',array[]::text[],'[]'::jsonb);
 exception when others then if position('Company media queue limit' in sqlerrm)=0 then raise;end if;failed:=true;end;
 if not failed then raise exception 'Company cap did not reject fourth job';end if;
 for i in 2..6 loop for n in 1..3 loop perform public.create_media_tool_job(tasks[i],i,'sfx_generate','audio','test','',array[]::text[],'[]'::jsonb);end loop;end loop;
 for n in 1..2 loop perform public.create_media_tool_job(tasks[7],7,'sfx_generate','audio','test','',array[]::text[],'[]'::jsonb);end loop;
 failed:=false;begin perform public.create_media_tool_job(tasks[7],7,'sfx_generate','audio','global cap','',array[]::text[],'[]'::jsonb);
 exception when others then if position('Global media queue limit' in sqlerrm)=0 then raise;end if;failed:=true;end;
 if not failed then raise exception 'Global cap did not reject job 21';end if;
 update autopolis_private.media_tool_jobs set status='succeeded',updated_at=now() where status='queued' and created_at>=started;
 update autopolis_private.media_tool_jobs set artifacts=jsonb_build_array(jsonb_build_object('size_bytes',10485760)),updated_at=now() where created_at>=started;
 failed:=false;begin perform public.create_media_tool_job(tasks[1],1,'sfx_generate','audio','output budget test','',array[]::text[],'[]'::jsonb);
 exception when others then if position('Global media output storage budget' in sqlerrm)=0 then raise;end if;failed:=true;end;
 if not failed then raise exception '200 MB output storage cap did not reject another job';end if;
 update autopolis_private.media_tool_jobs set artifacts='[]'::jsonb,updated_at=now() where created_at>=started;
 for i in 2..8 loop select public.create_media_tool_task_asset(tasks[i],'asset-'||i||'.bin','application/octet-stream',52428800) into asset;
 aid:=(asset->>'asset_id')::uuid;if not public.confirm_media_tool_task_asset(tasks[i],aid,52428800) then raise exception 'Asset confirmation failed';end if;end loop;
 failed:=false;begin perform public.create_media_tool_task_asset(tasks[1],'global-overflow.bin','application/octet-stream',52428800);
 exception when others then if position('Global media input storage budget' in sqlerrm)=0 then raise;end if;failed:=true;end;
 if not failed then raise exception '400 MB global input cap did not reject upload';end if;
 failed:=false;begin perform public.create_media_tool_task_asset(tasks[2],'task-overflow.bin','application/octet-stream',1);
 exception when others then if position('Task media inputs exceed 10 files / 50 MB' in sqlerrm)=0 then raise;end if;failed:=true;end;
 if not failed then raise exception '50 MB per-task cap did not reject extra byte';end if;
 select id into aid from autopolis_private.media_tool_task_assets where task_id=tasks[2] and file_name='asset-2.bin';
 update autopolis_private.media_tool_task_assets set uploaded_at=now()-interval '49 hours' where id=aid;
 select (public.create_media_tool_task_asset(tasks[1],'stale-unconfirmed.bin','application/octet-stream',1)->>'asset_id')::uuid into pending_id;
 update autopolis_private.media_tool_task_assets set created_at=now()-interval '49 hours' where id=pending_id;
 select public.create_media_tool_job(tasks[2],2,'sfx_generate','audio','retention fixture','',array[]::text[],'[]'::jsonb) into j;
 jid:=(j->>'job_id')::uuid;
 update autopolis_private.media_tool_jobs set status='succeeded',updated_at=now()-interval '49 hours',
 artifacts=jsonb_build_array(jsonb_build_object('object_path','media-tool-jobs/'||jid::text||'/review.wav','size_bytes',8,'sha256',repeat('a',64))) where id=jid;
 select count(*) into expired from public.list_expired_media_tool_storage(48) where job_id=jid or asset_id in (aid,pending_id);
 if expired<>3 then raise exception 'Expected expired output/input rows including stale reservation, got %',expired;end if;
 perform public.mark_expired_media_tool_storage(array[jid],array[aid,pending_id]);
 if (select artifacts from autopolis_private.media_tool_jobs where id=jid)<>'[]'::jsonb then raise exception 'Expired artifact refs remain';end if;
 if not ((select result from autopolis_private.media_tool_jobs where id=jid)->>'artifact_expired'='true') then raise exception 'Expiration marker missing';end if;
 if exists(select 1 from autopolis_private.media_tool_task_assets where id in (aid,pending_id)) then raise exception 'Expired input metadata remains';end if;
 raise notice 'MEDIA_TOOL_BUDGET_SQL_PASS queue=20 company=3 input=400MB retention=48h';
end $$;
