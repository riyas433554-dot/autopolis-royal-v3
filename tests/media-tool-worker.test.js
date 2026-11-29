import test from 'node:test';
import assert from 'node:assert/strict';
import { createMediaToolWorkerHandler, safeOutputPath } from '../api/media-tool-worker-core.js';
import { isRequestAuthExempt } from '../api/owner-auth.js';

function response() {
  return { headers: {}, statusCode: 200, setHeader(k,v){this.headers[k]=v;}, status(n){this.statusCode=n;return this;}, json(v){this.body=v;return this;}, end(){return this;} };
}
function request(body, token='worker-secret') { return { method:'POST', headers:{authorization:token ? 'Bearer '+token : ''}, body }; }

test('worker endpoint rejects missing token and non-POST requests', async () => {
  const handler=createMediaToolWorkerHandler({supabaseClient:{rpc:async()=>({data:null,error:null})},env:{MEDIA_TOOL_WORKER_TOKEN:'worker-secret'}});
  let res=response(); await handler(request({action:'claim'},''),res); assert.equal(res.statusCode,401);
  res=response(); await handler({method:'GET',headers:{},body:{}},res); assert.equal(res.statusCode,405);
});

test('claim returns lease data and ignores caller task ids', async () => {
  const calls=[];
  const handler=createMediaToolWorkerHandler({supabaseClient:{rpc:async(name,args)=>{calls.push({name,args});return {data:name==='claim_media_tool_job'?{id:'00000000-0000-4000-8000-000000000001',lease_token:'00000000-0000-4000-8000-000000000002',project_files:[]}:[],error:null};}},env:{MEDIA_TOOL_WORKER_TOKEN:'worker-secret'}});
  const res=response(); await handler(request({action:'claim',worker_id:'runner-1',task_id:999}),res);
  assert.equal(res.statusCode,200); assert.equal(calls[0].name,'claim_media_tool_job'); assert.equal(calls[0].args.p_worker_id,'runner-1');
  assert.equal(res.body.job.id,'00000000-0000-4000-8000-000000000001');
});

test('signed upload URL requires current lease and confines object to job prefix', async () => {
  const jobId='00000000-0000-4000-8000-000000000001',lease='00000000-0000-4000-8000-000000000002';
  const calls=[];
  const storage={getBucket:async()=>({error:null}),from:()=>({createSignedUploadUrl:async(path)=>{calls.push(path);return {data:{signedUrl:'https://storage.example/signed',token:'signed'},error:null};}})};
  const client={storage,rpc:async(name)=>({data:name==='get_media_tool_job_for_worker'?{id:jobId}:null,error:null})};
  const handler=createMediaToolWorkerHandler({supabaseClient:client,env:{MEDIA_TOOL_WORKER_TOKEN:'worker-secret'}});
  const res=response(); await handler(request({action:'upload_url',job_id:jobId,lease_token:lease,path:'render/final.png',mime_type:'image/png'}),res);
  assert.equal(res.statusCode,200); assert.equal(calls[0],'media-tool-jobs/'+jobId+'/render/final.png');
  assert.throws(()=>safeOutputPath('../secret'),/unsafe/);
});

test('completion rejects artifacts outside job prefix and stale leases', async () => {
  const jobId='00000000-0000-4000-8000-000000000001',lease='00000000-0000-4000-8000-000000000002';
  const handler=createMediaToolWorkerHandler({supabaseClient:{rpc:async()=>({data:false,error:null})},env:{MEDIA_TOOL_WORKER_TOKEN:'worker-secret'}});
  const res=response(); await handler(request({action:'complete',job_id:jobId,lease_token:lease,status:'succeeded',artifacts:[{object_path:'media-tool-jobs/other/file.png',size_bytes:2,sha256:'a'.repeat(64)}]}),res);
  assert.equal(res.statusCode,400);
  const tooLarge=response(); await handler(request({action:'complete',job_id:jobId,lease_token:lease,status:'succeeded',artifacts:[{object_path:'media-tool-jobs/'+jobId+'/large.mp4',size_bytes:50*1024*1024+1,sha256:'a'.repeat(64)}]}),tooLarge);
  assert.equal(tooLarge.statusCode,400);
  const traversal=response(); await handler(request({action:'complete',job_id:jobId,lease_token:lease,status:'succeeded',artifacts:[{object_path:'media-tool-jobs/'+jobId+'/render/../escape.png',size_bytes:2,sha256:'a'.repeat(64)}]}),traversal);
  assert.equal(traversal.statusCode,400);
  const stale=response(); await handler(request({action:'complete',job_id:jobId,lease_token:lease,status:'succeeded',artifacts:[]}),stale);
  assert.equal(stale.statusCode,409);
});


test('media worker route bypasses owner session middleware and enforces its own worker bearer token', () => {
  assert.equal(isRequestAuthExempt('/api/media-tool-worker','media-tool-worker'),true);
});


test('has_work preflight reports queue state without claiming a job', async () => {
  let called=0;
  const handler=createMediaToolWorkerHandler({supabaseClient:{rpc:async(name)=>{called++;assert.equal(name,'has_pending_media_tool_jobs');return {data:true,error:null};}},env:{MEDIA_TOOL_WORKER_TOKEN:'worker-secret'}});
  const res=response();await handler(request({action:'has_work'}),res);
  assert.equal(res.statusCode,200);assert.equal(res.body.has_work,true);assert.equal(called,1);
});


test('claim returns lease-scoped signed URLs for confirmed private input assets', async () => {
  const jobId='00000000-0000-4000-8000-000000000091',lease='00000000-0000-4000-8000-000000000092';
  const calls=[];
  const storage={getBucket:async()=>({error:null}),from:bucket=>({createSignedUrl:async(path,ttl)=>{calls.push({bucket,path,ttl});return {data:{signedUrl:'https://private.example/input'},error:null};}})};
  const client={storage,rpc:async(name)=> {
    if(name==='claim_media_tool_job')return {data:{id:jobId,lease_token:lease},error:null};
    if(name==='get_media_tool_task_assets_for_worker')return {data:[{asset_id:'00000000-0000-4000-8000-000000000093',object_path:'media-inputs/task-9/a/scene.blend',relative_path:'assets/a/scene.blend',size_bytes:100}],error:null};
    return {data:null,error:null};
  }};
  const handler=createMediaToolWorkerHandler({supabaseClient:client,env:{MEDIA_TOOL_WORKER_TOKEN:'worker-secret'}});
  const res=response();await handler(request({action:'claim'}),res);
  assert.equal(res.statusCode,200);assert.equal(res.body.job.input_assets[0].signed_url,'https://private.example/input');
  assert.deepEqual(calls,[{bucket:'autopolis-media-tool-inputs',path:'media-inputs/task-9/a/scene.blend',ttl:3600}]);
});
