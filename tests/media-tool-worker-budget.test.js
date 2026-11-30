import test from 'node:test';
import assert from 'node:assert/strict';
import { createMediaToolWorkerHandler } from '../api/media-tool-worker-core.js';

function response() {
  return { headers: {}, statusCode: 200, setHeader(k,v){this.headers[k]=v;}, status(n){this.statusCode=n;return this;}, json(v){this.body=v;return this;}, end(){return this;} };
}
function request(body) { return { method:'POST', headers:{authorization:'Bearer worker-secret'}, body }; }

test('completion rejects aggregate artifacts above the 50 MB storage budget', async () => {
  const jobId='00000000-0000-4000-8000-000000000001', lease='00000000-0000-4000-8000-000000000002';
  const handler=createMediaToolWorkerHandler({supabaseClient:{rpc:async()=>({data:false,error:null})},env:{MEDIA_TOOL_WORKER_TOKEN:'worker-secret'}});
  const artifacts=[6,6].map((mb,index)=>({object_path:'media-tool-jobs/'+jobId+'/file-'+index+'.bin',size_bytes:mb*1024*1024,sha256:'a'.repeat(64)}));
  const res=response();
  await handler(request({action:'complete',job_id:jobId,lease_token:lease,status:'succeeded',artifacts}),res);
  assert.equal(res.statusCode,400);
  assert.match(res.body.error,/artifact/i);
});

test('cleanup removes allowlisted expired objects before marking references',async()=>{
 const jobId='00000000-0000-4000-8000-000000000011',assetId='00000000-0000-4000-8000-000000000012',removed=[],calls=[];
 const client={rpc:async(name,args)=>{calls.push({name,args});if(name==='list_expired_media_tool_storage')return {data:[
 {bucket:'autopolis-media-tool-artifacts',object_path:'media-tool-jobs/'+jobId+'/review.mp4',job_id:jobId,asset_id:null},
 {bucket:'autopolis-media-tool-inputs',object_path:'media-inputs/task-9/'+assetId+'/scene.blend',job_id:null,asset_id:assetId}],error:null};
 if(name==='mark_expired_media_tool_storage')return {data:{jobs:1,assets:1},error:null};return {data:null,error:null};},
 storage:{from:bucket=>({remove:async paths=>{removed.push({bucket,paths});return {data:paths,error:null};}})}};
 const handler=createMediaToolWorkerHandler({supabaseClient:client,env:{MEDIA_TOOL_WORKER_TOKEN:'worker-secret'}});
 const res=response();await handler(request({action:'cleanup'}),res);assert.equal(res.statusCode,200);assert.equal(res.body.deleted_objects,2);
 assert.deepEqual(removed.map(x=>x.bucket).sort(),['autopolis-media-tool-artifacts','autopolis-media-tool-inputs']);
 assert.equal(calls[1].name,'mark_expired_media_tool_storage');assert.deepEqual(calls[1].args.p_job_ids,[jobId]);assert.deepEqual(calls[1].args.p_asset_ids,[assetId]);
  assert.equal(calls[2].name,'prune_media_tool_job_history');assert.equal(calls[2].args.p_retention_days,14);
});
test('cleanup refuses expired objects outside private bucket paths',async()=>{
 const client={rpc:async()=>({data:[{bucket:'autopolis-media-tool-artifacts',object_path:'public/other.png',job_id:null,asset_id:null}],error:null}),storage:{from:()=>({remove:async()=>({data:[],error:null})})}};
 const handler=createMediaToolWorkerHandler({supabaseClient:client,env:{MEDIA_TOOL_WORKER_TOKEN:'worker-secret'}});
 const res=response();await handler(request({action:'cleanup'}),res);assert.equal(res.statusCode,500);
});

test('cleanup prunes history when no storage objects are expired',async()=>{
 const calls=[];const client={rpc:async(name)=>{calls.push(name);if(name==='list_expired_media_tool_storage')return {data:[],error:null};if(name==='prune_media_tool_job_history')return {data:3,error:null};return {data:null,error:null};}};
 const handler=createMediaToolWorkerHandler({supabaseClient:client,env:{MEDIA_TOOL_WORKER_TOKEN:'worker-secret'}});
 const res=response();await handler(request({action:'cleanup'}),res);assert.equal(res.statusCode,200);assert.equal(res.body.pruned_jobs,3);
 assert.deepEqual(calls,['list_expired_media_tool_storage','prune_media_tool_job_history']);
});

test('worker egress reservation requires a valid leased job and records byte amount',async()=>{
 const jobId='00000000-0000-4000-8000-000000000021',token='00000000-0000-4000-8000-000000000022',calls=[];
 const client={rpc:async(name,args)=>{calls.push({name,args});return {data:{reserved_bytes:1024},error:null};}};
 const handler=createMediaToolWorkerHandler({supabaseClient:client,env:{MEDIA_TOOL_WORKER_TOKEN:'worker-secret'}});
 const res=response();await handler(request({action:'reserve_egress',job_id:jobId,lease_token:token,bytes:1024}),res);
 assert.equal(res.statusCode,200);assert.equal(calls[0].name,'reserve_media_tool_egress');assert.equal(calls[0].args.p_bytes,1024);
});
test('worker egress reservation rejects more than 50 MB per job before database call',async()=>{
 let calls=0;const client={rpc:async()=>{calls++;return {data:null,error:null};}};
 const handler=createMediaToolWorkerHandler({supabaseClient:client,env:{MEDIA_TOOL_WORKER_TOKEN:'worker-secret'}});
 const res=response();await handler(request({action:'reserve_egress',job_id:'00000000-0000-4000-8000-000000000031',lease_token:'00000000-0000-4000-8000-000000000032',bytes:52428801}),res);
 assert.equal(res.statusCode,400);assert.equal(calls,0);
});
