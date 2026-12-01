import assert from 'node:assert/strict';
import test from 'node:test';
import { createVideoRenderCallbackHandler } from '../api/video-render-callback-core.js';

const HASH = 'a'.repeat(64);
const URL = 'https://media.autopolis.example/task-88.mp4';
class Query {
  constructor(db, table) { this.db=db; this.table=table; this.op='select'; this.filters=[]; this.values=null; this.columns='*'; }
  select(columns='*') { this.columns=columns; return this; }
  update(values) { this.op='update'; this.values=values; return this; }
  eq(key,value) { this.filters.push([key,value]); return this; }
  is(key,value) { this.filters.push([key,value]); return this; }
  in(key,values) { this.filters.push([key,values]); return this; }
  limit() { return this; }
  maybeSingle() { return this; }
  single() { return this; }
  execute() {
    const rows=this.db.tables[this.table]||[];
    const row=rows.find(item=>this.filters.every(([key,value])=>Array.isArray(value)?value.includes(item[key]):item[key]===value))||null;
    if(this.op==='update') {
      if(!row) return {data:null,error:null};
      Object.assign(row,this.values);
    }
    if(!row) return {data:null,error:null};
    const data=this.columns==='*'?row:Object.fromEntries(String(this.columns).split(',').map(k=>k.trim()).filter(Boolean).map(k=>[k,row[k]]));
    return {data,error:null};
  }
  then(resolve,reject) { return Promise.resolve().then(()=>this.execute()).then(resolve,reject); }
}
class FakeSupabase {
  constructor(job,task) { this.tables={video_render_jobs:[job],tasks:[task],connected_accounts:[]}; this.reads=[]; }
  from(table) { this.reads.push(table); return new Query(this,table); }
}
function fixture({provider='private_test',status='queued',marker=true}={}) {
  const job={id:5,task_id:88,renderer_job_id:'render-88',provider,status,provider_url:'https://youtube.example/watch/88',qc_report:null,video_url:null};
  const task={id:88,title:'Private QC',description:marker?'[AUTOPOLIS PRIVATE QC TEST] callback check':'ordinary render',status:'done',deliverable_type:'video',result:'Fixture narration'};
  const db=new FakeSupabase(job,task); let publishCalls=0;
  const handler=createVideoRenderCallbackHandler({
    supabaseClient:db,
    publishHandler:async(_req,res)=>{publishCalls++;return res.status(200).json({ok:true});},
    env:{VIDEO_RENDERER_CALLBACK_TOKEN:'callback-secret',NEXT_PUBLIC_SUPABASE_URL:'https://project.supabase.co',AUTOPOLIS_MEDIA_HOSTS:'media.autopolis.example',VIDEO_QC_MAX_UNNARRATED_SECONDS:'3'},
    logger:{error(){}},
  });
  return {job,task,db,handler,get publishCalls(){return publishCalls;}};
}
function report(){return {duration_seconds:10,voice_duration_seconds:9,width:1280,height:720,video_codec:'h264',audio_codec:'aac',resolution_profile:'720p',deliverable_type:'video',size_bytes:1234,artifact_sha256:HASH};}
function body(overrides={}){return {job_id:'render-88',task_id:88,provider:'private_test',private_test:true,artifact_sha256:HASH,video_url:URL,qc_passed:true,qc_report:report(),...overrides};}
function response(){return {statusCode:200,body:null,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;},setHeader(){},end(){}};}
async function call(f,payload,auth='Bearer callback-secret'){const res=response();await f.handler({method:'POST',headers:{authorization:auth},body:payload},res);return res;}

test('callback auth fails before any database access',async()=>{const f=fixture();const res=await call(f,body(),'Bearer wrong');assert.equal(res.statusCode,401);assert.deepEqual(f.db.reads,[]);assert.equal(f.publishCalls,0);});
test('private callback validates, becomes ready, and replay never publishes',async()=>{const f=fixture();const first=await call(f,body());assert.equal(first.statusCode,200);assert.equal(first.body.status,'ready');assert.equal(f.job.qc_report.private_test,true);assert.equal(f.db.reads.includes('connected_accounts'),false);assert.equal(f.publishCalls,0);const replay=await call(f,body());assert.equal(replay.body.status,'ready');assert.equal(f.publishCalls,0);});
test('private callback rejects missing marker, wrong provider and wrong task id',async()=>{let f=fixture();let res=await call(f,body({private_test:false}));assert.equal(res.statusCode,400);assert.match(res.body.error,/marker/);f=fixture();res=await call(f,body({provider:'external'}));assert.equal(res.statusCode,400);assert.match(res.body.error,/provider/);f=fixture();res=await call(f,body({task_id:999}));assert.equal(res.statusCode,400);assert.match(res.body.error,/task_id/);});
test('private provider requires exact database marker and valid artifact hash/size',async()=>{let f=fixture({marker:false});let res=await call(f,body());assert.equal(res.body.status,'failed');assert.match(f.job.error,/exact private QC task marker/);f=fixture();const bad=report();bad.artifact_sha256='bad';bad.size_bytes=0;res=await call(f,body({artifact_sha256:'bad',qc_report:bad}));assert.equal(res.body.status,'failed');assert.match(f.job.error,/invalid artifact_sha256/);assert.equal(f.publishCalls,0);});
test('private callback rejects unsafe media host and failed QC',async()=>{let f=fixture();let res=await call(f,body({video_url:'https://evil.example/video.mp4'}));assert.equal(res.statusCode,400);assert.match(res.body.error,/allowlist/);f=fixture();res=await call(f,body({qc_passed:false,error:'fixture fail'}));assert.equal(res.body.status,'failed');assert.equal(f.publishCalls,0);});
test('private published replay is revalidated and routed only to ready',async()=>{const f=fixture({status:'published'});const res=await call(f,body());assert.equal(res.body.status,'ready');assert.equal(f.job.status,'ready');assert.equal(f.publishCalls,0);});
test('public published/publishing replay is idempotent and never repeats publish',async()=>{let f=fixture({provider:'external',status:'published',marker:false});f.job.provider_url='https://youtube.example/watch/88';let res=await call(f,body({provider:'external',private_test:false,artifact_sha256:undefined,qc_report:undefined}));assert.equal(res.body.already_published,true);assert.equal(f.publishCalls,0);f=fixture({provider:'external',status:'publishing',marker:false});res=await call(f,body({provider:'external',private_test:false,artifact_sha256:undefined,qc_report:undefined}));assert.equal(res.statusCode,202);assert.equal(res.body.status,'publishing');assert.equal(f.publishCalls,0);});
test('public job rejects private marker/provider mismatch',async()=>{const f=fixture({provider:'external',marker:false});const res=await call(f,body({provider:'private_test',private_test:true}));assert.equal(res.statusCode,400);assert.equal(f.publishCalls,0);});

test('public render QC only reaches ready for owner review; callback cannot publish',async()=>{
  const f=fixture({provider:'external',marker:false});
  const res=await call(f,body({provider:'external',private_test:false}));
  assert.equal(res.statusCode,200);
  assert.equal(res.body.status,'ready');
  assert.equal(res.body.review_required,true);
  assert.equal(f.job.status,'ready');
  assert.equal(f.job.qc_passed,true);
  assert.equal(f.db.reads.includes('connected_accounts'),false);
  assert.equal(f.publishCalls,0);
});
test('callback rejects a valid-shaped but drifted artifact hash',async()=>{
  const f=fixture();
  const qc=report();
  qc.artifact_sha256='b'.repeat(64);
  const res=await call(f,body({artifact_sha256:HASH,qc_report:qc}));
  assert.equal(res.statusCode,400);
  assert.match(res.body.error,/artifact hash mismatch/);
  assert.equal(f.job.status,'queued');
  assert.equal(f.publishCalls,0);
});


test('callback correlates a fast worker completion before renderer_job_id is saved',async()=>{
  const f=fixture({provider:'external',status:'submitting',marker:false});
  f.job.renderer_job_id=null;
  f.job.updated_at='2026-12-01T10:00:00.000Z';
  const payload=body({job_id:'worker-fast-123',provider:'external',private_test:false,artifact_sha256:undefined,qc_report:report(),job_created_at:Math.floor(Date.parse('2026-12-01T10:00:05.000Z')/1000),dispatch_started_at_ms:Date.parse('2026-12-01T10:00:00.000Z')});
  const res=await call(f,payload);
  assert.equal(res.statusCode,200);
  assert.equal(res.body.status,'ready');
  assert.equal(f.job.renderer_job_id,'worker-fast-123');
  assert.equal(f.job.status,'ready');
});


test('callback does not attach an old worker job to a newer submission attempt',async()=>{
  const f=fixture({provider:'external',status:'submitting',marker:false});
  f.job.renderer_job_id=null;
  f.job.updated_at='2026-12-01T10:00:10.000Z';
  const payload=body({job_id:'worker-old-456',provider:'external',private_test:false,artifact_sha256:undefined,qc_report:report(),job_created_at:Math.floor(Date.parse('2026-12-01T10:00:05.000Z')/1000)});
  const res=await call(f,payload);
  assert.equal(res.statusCode,404);
  assert.equal(f.job.renderer_job_id,null);
  assert.equal(f.job.status,'submitting');
});


test('exact dispatch marker rejects an old callback created in the same second',async()=>{
  const f=fixture({provider:'external',status:'submitting',marker:false});
  f.job.renderer_job_id=null;
  f.job.updated_at='2026-12-01T10:00:05.950Z';
  const payload=body({job_id:'worker-old-same-second',provider:'external',private_test:false,artifact_sha256:undefined,qc_report:report(),job_created_at:Math.floor(Date.parse('2026-12-01T10:00:05.000Z')/1000),dispatch_started_at_ms:Date.parse('2026-12-01T10:00:05.900Z')});
  const res=await call(f,payload);
  assert.equal(res.statusCode,404);
  assert.equal(f.job.renderer_job_id,null);
  assert.equal(f.job.status,'submitting');
});


test('exact dispatch marker accepts a callback after an ambiguous dispatch error marked the row failed',async()=>{
  const f=fixture({provider:'external',status:'failed',marker:false});
  f.job.renderer_job_id=null;
  f.job.updated_at='2026-12-01T10:00:05.950Z';
  const payload=body({job_id:'worker-late-accepted',provider:'external',private_test:false,artifact_sha256:undefined,qc_report:report(),job_created_at:Math.floor(Date.parse('2026-12-01T10:00:05.000Z')/1000),dispatch_started_at_ms:Date.parse('2026-12-01T10:00:05.950Z')});
  const res=await call(f,payload);
  assert.equal(res.statusCode,200);
  assert.equal(f.job.renderer_job_id,'worker-late-accepted');
  assert.equal(f.job.status,'ready');
});
