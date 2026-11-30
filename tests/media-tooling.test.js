import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  buildProjectFileBundle,
  dispatchMediaToolJob,
  getMediaToolchainStatus,
  getMediaToolJobStatus,
  validateMediaToolRequest,
} from '../api/media-tooling.js';


test('bundles only task-private files under the requested project path', () => {
  const validated = validateMediaToolRequest({
    action: 'godot_test', request: 'Run headless tests', project_path: 'game',
  });
  const files = [
    { path: 'game/project.godot', content: 'config', mime_type: 'text/plain' },
    { path: 'game/main.tscn', content: '[gd_scene]', mime_type: 'text/plain' },
    { path: 'other/secret.txt', content: 'not part of project', mime_type: 'text/plain' },
  ];
  const bundle = buildProjectFileBundle(files, validated);
  assert.deepEqual(bundle.map(file => file.path), ['game/project.godot', 'game/main.tscn']);
  assert.equal(bundle[0].content, 'config');
});

test('project bundle rejects missing requested files, traversal, and excessive bundle size', () => {
  const validated = validateMediaToolRequest({
    action: 'blender_render', request: 'Render scene', project_path: 'scene',
    input_paths: ['scene/main.py'],
  });
  assert.throws(() => buildProjectFileBundle([], validated), /input file not found/);
  assert.throws(() => validateMediaToolRequest({
    action: 'godot_test', request: 'run', input_paths: ['../secret'],
  }), /safe relative/);
  assert.throws(() => buildProjectFileBundle(Array.from({ length: 21 }, (_, i) => ({
    path: 'src/file' + i + '.gd', content: 'x',
  })), validateMediaToolRequest({ action: 'sfx_generate', request: 'make sound' })), /20 files/);
});

test('project bundle enforces the total text payload byte limit', () => {
  const validated = validateMediaToolRequest({ action: 'sfx_generate', request: 'generate audio' });
  const files = Array.from({ length: 6 }, (_, i) => ({
    path: 'src/file' + i + '.txt', content: 'x'.repeat(90000),
  }));
  assert.throws(() => buildProjectFileBundle(files, validated), /500 KB total/);
});

test('toolchain status clearly reports missing worker configuration', async () => {
  const status = await getMediaToolchainStatus({ env: {} });
  assert.equal(status.status, 'not_configured');
  assert.deepEqual(status.missing, ['MEDIA_TOOL_WORKER_URL', 'MEDIA_TOOL_WORKER_TOKEN']);
});

test('media action and project paths are allowlisted and traversal-safe', () => {
  assert.equal(validateMediaToolRequest({ action: 'godot_test', request: 'run project tests' }).feature, 'godot');
  assert.throws(() => validateMediaToolRequest({ action: 'shell', request: 'rm -rf /' }), /Unsupported/);
  assert.throws(() => validateMediaToolRequest({ action: 'blender_render', request: 'render', project_path: '../secret' }), /safe relative/);
  assert.throws(() => validateMediaToolRequest({ action: 'ffmpeg_transcode', request: 'encode', input_paths: ['/etc/passwd'] }), /safe relative/);
});

test('company media dispatch requires same-company context and advertised feature', async () => {
  const task = { id: 7, company_id: 12 };
  const profile = { lifecycle_status: 'company', company_id: 12 };
  const env = { MEDIA_TOOL_WORKER_URL: 'https://worker.example', MEDIA_TOOL_WORKER_TOKEN: 'test-token' };
  let jobBody;
  const fetchImpl = async (url, options) => {
    if (url.endsWith('/v1/media/capabilities')) {
      return { ok: true, status: 200, json: async () => ({ features: ['godot'] }) };
    }
    jobBody = JSON.parse(options.body);
    return { ok: true, status: 202, json: async () => ({ job_id: 'job-123', status: 'queued' }) };
  };
  const result = await dispatchMediaToolJob({
    task, profile, env, fetchImpl,
    projectFiles: [{ path: 'game/project.godot', content: 'config', mime_type: 'text/plain' }],
    args: { action: 'godot_test', request: 'Run import and headless tests', project_path: 'game' },
  });
  assert.equal(result.job_id, 'job-123');
  assert.equal(jobBody.task_id, 7);
  assert.equal(jobBody.company_id, 12);
  assert.equal(jobBody.action, 'godot_test');
  assert.deepEqual(jobBody.project_files.map(file => file.path), ['game/project.godot']);
  assert.equal(jobBody.project_files[0].content, 'config');
  await assert.rejects(() => dispatchMediaToolJob({
    task, profile: { ...profile, company_id: 3 }, env, fetchImpl,
    args: { action: 'godot_test', request: 'run tests' },
  }), /assigned company task/);
});

test('worker missing feature and non-HTTPS remote endpoint fail closed', async () => {
  const task = { id: 1, company_id: 2 };
  const profile = { lifecycle_status: 'company', company_id: 2 };
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ features: ['ffmpeg'] }) });
  await assert.rejects(() => dispatchMediaToolJob({
    task, profile, fetchImpl,
    projectFiles: [{ path: 'scene/main.py', content: 'import bpy' }],
    env: { MEDIA_TOOL_WORKER_URL: 'https://worker.example', MEDIA_TOOL_WORKER_TOKEN: 'x' },
    args: { action: 'blender_render', request: 'render scene', project_path: 'scene' },
  }), /does not advertise/);
  await assert.rejects(() => getMediaToolchainStatus({
    env: { MEDIA_TOOL_WORKER_URL: 'http://remote.example', MEDIA_TOOL_WORKER_TOKEN: 'x' },
  }), /must use HTTPS/);
});

test('media job polling enforces task/company ownership and returns worker receipt', async () => {
  const task = { id: 9, company_id: 4 };
  const profile = { lifecycle_status: 'company', company_id: 4 };
  const env = { MEDIA_TOOL_WORKER_URL: 'https://worker.example', MEDIA_TOOL_WORKER_TOKEN: 'x' };
  const fetchImpl = async () => ({
    ok: true, status: 200,
    json: async () => ({ task_id: 9, company_id: 4, status: 'succeeded', result: { exit_code: 0 }, artifacts: [{ path: 'out/render.mp4', sha256: 'abc' }], receipt: { tool_version: 'ffmpeg 7' } }),
  });
  const result = await getMediaToolJobStatus({ task, profile, jobId: 'job_9', env, fetchImpl });
  assert.equal(result.status, 'succeeded');
  assert.equal(result.receipt.tool_version, 'ffmpeg 7');
  await assert.rejects(() => getMediaToolJobStatus({ task, profile, jobId: '../other', env, fetchImpl }), /Invalid/);
  const wrongOwnerFetch = async () => ({
    ok: true, status: 200,
    json: async () => ({ task_id: 9, company_id: 5, status: 'succeeded' }),
  });
  await assert.rejects(() => getMediaToolJobStatus({ task, profile, jobId: 'job_9', env, fetchImpl: wrongOwnerFetch }), /ownership mismatch/);
});


test('GitHub Actions worker queues company media jobs when explicitly enabled', async () => {
  const task={id:31,company_id:8},profile={lifecycle_status:'company',company_id:8};
  const env={MEDIA_TOOL_GITHUB_ACTIONS_ENABLED:'true',MEDIA_TOOL_WORKER_TOKEN:'worker-secret'};
  let call;
  const supabaseClient={rpc:async(name,args)=>{call={name,args};return {data:{job_id:'00000000-0000-4000-8000-000000000031',status:'queued'},error:null};}};
  const result=await dispatchMediaToolJob({task,profile,args:{action:'sfx_generate',request:'Create a short UI confirmation sound'},env,supabaseClient});
  assert.equal(result.status,'queued');assert.equal(result.worker,'github-actions-ephemeral');
  assert.equal(call.name,'create_media_tool_job');assert.equal(call.args.p_company_id,8);
});

test('GitHub worker status polling scopes job to current task and company', async () => {
  const task={id:32,company_id:9},profile={lifecycle_status:'company',company_id:9};
  const env={MEDIA_TOOL_GITHUB_ACTIONS_ENABLED:'true',MEDIA_TOOL_WORKER_TOKEN:'worker-secret'};
  let args;
  const supabaseClient={rpc:async(name,value)=>{args={name,value};return {data:{status:'succeeded',artifacts:[],receipt:{sandbox_network:'disabled'}},error:null};}};
  const result=await getMediaToolJobStatus({task,profile,jobId:'00000000-0000-4000-8000-000000000032',env,supabaseClient});
  assert.equal(result.status,'succeeded');assert.equal(args.name,'get_media_tool_job_for_company');
  assert.equal(args.value.p_task_id,32);assert.equal(args.value.p_company_id,9);
  await assert.rejects(()=>getMediaToolJobStatus({task,profile,jobId:'../other',env,supabaseClient}),/Invalid/);
});

test('GitHub worker is reported only when explicitly enabled and token exists', async () => {
  const status=await getMediaToolchainStatus({env:{MEDIA_TOOL_GITHUB_ACTIONS_ENABLED:'true',MEDIA_TOOL_WORKER_TOKEN:'worker-secret'}});
  assert.equal(status.status,'queued_worker');assert.ok(status.supported_actions.includes('blender_render'));
  assert.equal(status.dispatch_mode,'scheduled_fallback');
  assert.equal(status.supported_actions.includes('voice_synthesize'),false);
});


test('GitHub media artifact links are signed only for the same job object prefix', async () => {
  const id='00000000-0000-4000-8000-000000000041';
  const task={id:41,company_id:11},profile={lifecycle_status:'company',company_id:11};
  const env={MEDIA_TOOL_GITHUB_ACTIONS_ENABLED:'true',MEDIA_TOOL_WORKER_TOKEN:'worker-secret'};
  const signedPaths=[];
  const supabaseClient={
    rpc:async()=>({data:{status:'succeeded',artifacts:[
      {object_path:'media-tool-jobs/'+id+'/render.png',path:'render.png',size_bytes:12,sha256:'b'.repeat(64)},
      {object_path:'media-tool-jobs/another-job/private.png',path:'private.png',size_bytes:3,sha256:'c'.repeat(64)}
    ]},error:null}),
    storage:{from:bucket=>({createSignedUrl:async(path,ttl)=>{signedPaths.push({bucket,path,ttl});return {data:{signedUrl:'https://private.example/signed'},error:null};}})}
  };
  const result=await getMediaToolJobStatus({task,profile,jobId:id,env,supabaseClient});
  assert.equal(result.artifacts[0].download_url,'https://private.example/signed');
  assert.equal(result.artifacts[1].download_url,null);
  assert.deepEqual(signedPaths,[{bucket:'autopolis-media-tool-artifacts',path:'media-tool-jobs/'+id+'/render.png',ttl:3600}]);
});


test('GitHub media queue dispatches a bounded workflow when a scoped Actions token is configured',async()=>{
 const task={id:52,company_id:14},profile={lifecycle_status:'company',company_id:14};
 const env={MEDIA_TOOL_GITHUB_ACTIONS_ENABLED:'true',MEDIA_TOOL_WORKER_TOKEN:'worker-secret',MEDIA_WORKER_GITHUB_TOKEN:'actions-token',MEDIA_WORKER_GITHUB_REF:'main'};
 let info;const supabaseClient={rpc:async()=>({data:{job_id:'00000000-0000-4000-8000-000000000052',status:'queued'},error:null})};
 const fetchImpl=async(url,options)=>{info={url,options};return {ok:true,status:204};};
 const result=await dispatchMediaToolJob({task,profile,args:{action:'sfx_generate',request:'Generate notification SFX'},env,supabaseClient,fetchImpl});
 assert.equal(result.status,'queued');assert.equal(result.dispatch_requested,true);
 assert.equal(info.url,'https://api.github.com/repos/riyas433554-dot/autopolis-royal-v3/actions/workflows/ephemeral-media-worker.yml/dispatches');
 assert.equal(info.options.method,'POST');assert.deepEqual(JSON.parse(info.options.body),{ref:'main'});
});
test('GitHub media dispatch refuses unapproved refs',async()=>{
 const task={id:53,company_id:14},profile={lifecycle_status:'company',company_id:14};
 const env={MEDIA_TOOL_GITHUB_ACTIONS_ENABLED:'true',MEDIA_TOOL_WORKER_TOKEN:'worker-secret',MEDIA_WORKER_GITHUB_TOKEN:'actions-token',MEDIA_WORKER_GITHUB_REF:'pull/39/head'};
 let calls=0;const supabaseClient={rpc:async()=>({data:{job_id:'00000000-0000-4000-8000-000000000053'},error:null})};
 const result=await dispatchMediaToolJob({task,profile,args:{action:'sfx_generate',request:'Generate sound'},env,supabaseClient,fetchImpl:async()=>{calls++;return {ok:true,status:204};}});
 assert.equal(result.status,'queued');assert.equal(result.dispatch_requested,false);assert.match(result.dispatch_error,/invalid|allowlisted/i);assert.equal(calls,0);
});

test('binary task asset paths satisfy media input selection without textifying binary bytes', () => {
  const assetPath='assets/00000000-0000-4000-8000-000000000081/scene.blend';
  const validated=validateMediaToolRequest({action:'blender_render',request:'Render attached Blender scene',input_paths:[assetPath]});
  assert.deepEqual(buildProjectFileBundle([],validated,[assetPath]),[]);
  assert.throws(()=>buildProjectFileBundle([],validated,[]),/input file not found|requires private project source/i);
});


test('queued Blender jobs carry exact binary asset paths without bundling them as text', async () => {
  const task={id:81,company_id:21},profile={lifecycle_status:'company',company_id:21};
  const assetPath='assets/00000000-0000-4000-8000-000000000081/scene.blend';
  const env={MEDIA_TOOL_GITHUB_ACTIONS_ENABLED:'true',MEDIA_TOOL_WORKER_TOKEN:'worker-secret'};
  let call;
  const supabaseClient={rpc:async(name,args)=>{call={name,args};return {data:{job_id:'00000000-0000-4000-8000-000000000081'},error:null};}};
  const result=await dispatchMediaToolJob({task,profile,args:{action:'blender_render',request:'Render uploaded Blender scene',input_paths:[assetPath]},
    projectFiles:[],inputAssets:[{relative_path:assetPath,file_name:'scene.blend',size_bytes:123}],env,supabaseClient});
  assert.equal(result.status,'queued');assert.equal(call.args.p_input_paths[0],assetPath);
  assert.deepEqual(call.args.p_project_files,[]);
});


test('Godot bundles project text files even when input_paths selects an attached binary asset', () => {
  const assetPath='assets/00000000-0000-4000-8000-000000000082/texture.png';
  const validated=validateMediaToolRequest({action:'godot_test',request:'Run project with attached texture',project_path:'game',input_paths:[assetPath]});
  const bundle=buildProjectFileBundle([{path:'game/project.godot',content:'config_version=5'},{path:'game/main.gd',content:'extends Node'}],validated,[assetPath]);
  assert.deepEqual(bundle.map(file=>file.path),['game/project.godot','game/main.gd']);
});

test('3D game composite action bundles the Godot project and Blender source into one job', () => {
  const validated = validateMediaToolRequest({
    action: 'game_3d_pipeline',
    request: 'Render Blender assets, import into Godot, run headless tests and export a Linux build',
    project_path: 'game',
  });
  assert.equal(validated.feature, 'godot');
  const files = [
    { path: 'game/project.godot', content: 'config' },
    { path: 'game/main.tscn', content: '[gd_scene]' },
    { path: 'game/assets/create_assets.py', content: 'import bpy' },
  ];
  assert.deepEqual(buildProjectFileBundle(files, validated).map(file => file.path), files.map(file => file.path));
  assert.throws(() => buildProjectFileBundle([], validated), /requires private project source files/);
});

test('VFX pipeline accepts only company task source bundles and maps to VFX capability', () => {
  const validated = validateMediaToolRequest({
    action: 'vfx_pipeline',
    request: 'Render Blender scene, composite a 3-second review cut and mux placeholder SFX',
    project_path: 'vfx',
  });
  assert.equal(validated.feature, 'vfx');
  const bundle = buildProjectFileBundle([
    { path: 'vfx/blender/create_scene.py', content: 'import bpy' },
  ], validated);
  assert.deepEqual(bundle.map(file => file.path), ['vfx/blender/create_scene.py']);
  assert.throws(() => buildProjectFileBundle([], validated), /requires private project source files/);
});

test('2D game composite action requires a private Godot project bundle', () => {
  const validated = validateMediaToolRequest({
    action: 'game_2d_pipeline',
    request: 'Import, headless-test and export a 2D Godot project',
    project_path: 'game',
  });
  assert.equal(validated.feature, 'godot');
  assert.deepEqual(buildProjectFileBundle([
    { path: 'game/project.godot', content: 'config' },
    { path: 'game/main.tscn', content: '[gd_scene]' },
  ], validated).map(file => file.path), ['game/project.godot', 'game/main.tscn']);
});

test('remote media workers must explicitly advertise composite production actions', async () => {
  const env = { MEDIA_TOOL_WORKER_URL: 'https://worker.example.test', MEDIA_TOOL_WORKER_TOKEN: 'token' };
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ features: ['godot'], supported_actions: ['godot_validate'] }),
  });
  const status = await getMediaToolchainStatus({ env, fetchImpl });
  assert.ok(status.supported_actions.includes('godot_validate'));
  assert.ok(!status.supported_actions.includes('game_2d_pipeline'));
  await assert.rejects(() => dispatchMediaToolJob({
    task: { id: 7, company_id: 12 },
    profile: { lifecycle_status: 'company', company_id: 12 },
    args: { action: 'game_2d_pipeline', request: 'Build game', project_path: 'game' },
    projectFiles: [
      { path: 'game/project.godot', content: 'config' },
      { path: 'game/main.tscn', content: '[gd_scene]' },
    ],
    env,
    fetchImpl,
  }), /does not explicitly advertise composite action/);
});

test('private worker migration exposes task assets to composite game and VFX pipelines', async () => {
  const migration = await readFile(new URL('../supabase/migrations/20261129180000_github_media_worker_queue.sql', import.meta.url), 'utf8');
  assert.match(migration, /j\.action in \('game_2d_pipeline','game_3d_pipeline','vfx_pipeline','cgi_render','vfx_composite'\)/);
});

test('archive artifacts receive private R2 signed download links, not Supabase URLs', async () => {
  const id='00000000-0000-4000-8000-000000000061';
  const task={id:61,company_id:17},profile={lifecycle_status:'company',company_id:17};
  const env={MEDIA_TOOL_GITHUB_ACTIONS_ENABLED:'true',MEDIA_TOOL_WORKER_TOKEN:'worker-secret',
    MEDIA_ARCHIVE_R2_ACCOUNT_ID:'0123456789abcdef0123456789abcdef',MEDIA_ARCHIVE_R2_BUCKET:'autopolis-archive',
    MEDIA_ARCHIVE_R2_ACCESS_KEY_ID:'test-access-key',MEDIA_ARCHIVE_R2_SECRET_ACCESS_KEY:'test-secret-key'};
  let storageCalls=0;
  const supabaseClient={rpc:async()=>({data:{status:'succeeded',artifacts:[
    {object_path:'media-tool-jobs/'+id+'/final/master.mp4',storage_class:'archive',
      archive_receipt:{uri:'https://archive.example.test/master.mp4'},size_bytes:1024,sha256:'d'.repeat(64)}
  ]},error:null}),storage:{from:()=>({createSignedUrl:async()=>{storageCalls++;return {data:{signedUrl:'https://wrong-supabase-url'},error:null};}})}};
  const result=await getMediaToolJobStatus({task,profile,jobId:id,env,supabaseClient});
  assert.match(result.artifacts[0].download_url,/X-Amz-Signature=/);
  assert.match(result.artifacts[0].archive_uri,/r2\\.cloudflarestorage\\.com/);
  assert.equal(storageCalls,0);
});
