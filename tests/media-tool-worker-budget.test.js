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
  const artifacts=[30,30].map((mb,index)=>({object_path:'media-tool-jobs/'+jobId+'/file-'+index+'.bin',size_bytes:mb*1024*1024,sha256:'a'.repeat(64)}));
  const res=response();
  await handler(request({action:'complete',job_id:jobId,lease_token:lease,status:'succeeded',artifacts}),res);
  assert.equal(res.statusCode,400);
  assert.match(res.body.error,/artifact/i);
});
