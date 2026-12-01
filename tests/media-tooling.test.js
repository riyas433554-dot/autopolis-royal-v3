import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dispatchMediaToolJob,
  getMediaToolchainStatus,
  getMediaToolJobStatus,
  sanitizeMediaArtifactBundle,
  resolveCompanyMediaInputs,
  listCompanyMediaFiles,
  validateMediaToolRequest,
} from '../api/media-tooling.js';

test('toolchain status clearly reports missing worker configuration', async () => {
  const status = await getMediaToolchainStatus({ env: {} });
  assert.equal(status.status, 'not_configured');
  assert.deepEqual(status.missing, ['MEDIA_TOOL_WORKER_URL', 'MEDIA_TOOL_WORKER_TOKEN']);
});

test('media action and project paths are allowlisted and traversal-safe', () => {
  assert.equal(validateMediaToolRequest({ action: 'godot_test', request: 'run project tests' }).feature, 'godot');
  assert.equal(validateMediaToolRequest({ action: 'genjutsu_recast', request: 'recast subject', input_paths: ['media/drive.mp4', 'media/character.png'] }).feature, 'genjutsu');
  assert.equal(validateMediaToolRequest({ action: 'genjutsu_recast', request: 'recast subject', input_paths: ['media/drive.mp4', 'media/ref-clip.mp4'] }).input_paths.length, 2);
  assert.throws(() => validateMediaToolRequest({ action: 'genjutsu_recast', request: 'recast subject', input_paths: ['media/drive.mp4'] }), /at least one reference video\/image/);
  assert.throws(() => validateMediaToolRequest({ action: 'genjutsu_recast', request: 'recast subject', input_paths: ['media/ref.png', 'media/drive.mp4'] }), /must start with a driving video/);
  assert.throws(() => validateMediaToolRequest({ action: 'genjutsu_recast', request: 'recast subject', input_paths: ['media/drive.mp4', 'media/ref.svg'] }), /reference videos or PNG/);
  assert.throws(() => validateMediaToolRequest({ action: 'genjutsu_recast', request: 'recast subject', input_paths: ['media/drive.mp4', ...Array.from({ length: 6 }, (_, i) => 'media/ref' + i + '.png')] }), /at least one reference video\/image/);
  assert.throws(() => validateMediaToolRequest({ action: 'shell', request: 'rm -rf /' }), /Unsupported/);
  assert.throws(() => validateMediaToolRequest({ action: 'blender_render', request: 'render', project_path: '../secret' }), /safe relative/);
  assert.throws(() => validateMediaToolRequest({ action: 'ffmpeg_transcode', request: 'encode', input_paths: ['/etc/passwd'] }), /safe relative/);
  assert.throws(() => validateMediaToolRequest({ action: 'godot_test', request: 'run', project_path: 'C:\\\\private' }), /safe relative/);
  assert.throws(() => validateMediaToolRequest({ action: 'blender_render', request: 'render', input_paths: ['assets//scene.blend'] }), /safe relative/);
});

test('company media dispatch requires same-company context and advertised feature', async () => {
  const task = { id: 7, company_id: 12 };
  const profile = { lifecycle_status: 'company', company_id: 12 };
  const env = { MEDIA_TOOL_WORKER_URL: 'https://worker.example', MEDIA_TOOL_WORKER_TOKEN: 'test-token' };
  let jobBody;
  const fetchImpl = async (url, options) => {
    if (url.endsWith('/v1/capabilities')) {
      return { ok: true, status: 200, json: async () => ({ features: ['godot'] }) };
    }
    jobBody = JSON.parse(options.body);
    return { ok: true, status: 202, json: async () => ({ job_id: 'job-123', status: 'queued' }) };
  };
  const result = await dispatchMediaToolJob({
    task, profile, env, fetchImpl, files: [{ path: 'project/main.gd', content: 'extends Node' }],
    args: { action: 'godot_test', request: 'Run import and headless tests', project_path: 'game' },
  });
  assert.equal(result.job_id, 'job-123');
  assert.equal(jobBody.task_id, 7);
  assert.equal(jobBody.company_id, 12);
  assert.equal(jobBody.action, 'godot_test');
  await assert.rejects(() => dispatchMediaToolJob({
    task, profile: { ...profile, company_id: 3 }, env, fetchImpl, files: [{ path: 'project/main.gd', content: 'extends Node' }],
    args: { action: 'godot_test', request: 'run tests' },
  }), /assigned company task/);
});

test('worker missing feature and non-HTTPS remote endpoint fail closed', async () => {
  const task = { id: 1, company_id: 2 };
  const profile = { lifecycle_status: 'company', company_id: 2 };
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ features: ['ffmpeg'] }) });
  await assert.rejects(() => dispatchMediaToolJob({
    task, profile, fetchImpl, files: [{ path: 'scene.blend', content: 'scene descriptor' }],
    env: { MEDIA_TOOL_WORKER_URL: 'https://worker.example', MEDIA_TOOL_WORKER_TOKEN: 'x' },
    args: { action: 'blender_render', request: 'render scene' },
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

test('private source bundle is bounded and rejects secret paths', () => {
  assert.deepEqual(sanitizeMediaArtifactBundle([{ path: 'project/main.gd', content: 'extends Node' }]), [
    { path: 'project/main.gd', content: 'extends Node' },
  ]);
  assert.throws(() => sanitizeMediaArtifactBundle([{ path: '.env', content: 'TOKEN=x' }]), /reserved file/);
  assert.throws(() => sanitizeMediaArtifactBundle([{ path: 'keys/signing.pem', content: 'secret' }]), /reserved file/);
  assert.throws(() => sanitizeMediaArtifactBundle([{ path: 'large.txt', content: 'x'.repeat(100001) }]), /100 KB/);
  assert.throws(() => sanitizeMediaArtifactBundle(Array.from({ length: 101 }, (_, i) => ({ path: 'a' + i + '.txt', content: '' }))), /100 files/);
});


test('Genjutsu dispatch sends only task-scoped paths, not signed URL credentials', async () => {
  const task = { id: 17, company_id: 8 };
  const profile = { lifecycle_status: 'company', company_id: 8 };
  const env = { MEDIA_TOOL_WORKER_URL: 'https://worker.example', MEDIA_TOOL_WORKER_TOKEN: 'token' };
  let body;
  const fetchImpl = async (url, options) => {
    if (url.endsWith('/v1/capabilities')) return { ok: true, status: 200, json: async () => ({ features: ['genjutsu'] }) };
    body = JSON.parse(options.body);
    return { ok: true, status: 202, json: async () => ({ job_id: 'genjutsu-job-1', status: 'queued' }) };
  };
  const args = {
    action: 'genjutsu_recast',
    request: '[PREVIEW-ONLY] Recast motion and restore source audio.',
    project_path: 'project',
    input_paths: [
      'company/8/tasks/17/123e4567-e89b-12d3-a456-426614174000/driving.mp4',
      'company/8/tasks/17/123e4567-e89b-12d3-a456-426614174001/character-reference.png',
    ],
  };
  const result = await dispatchMediaToolJob({ task, profile, env, fetchImpl, files: [], args });
  assert.equal(result.feature, 'genjutsu');
  assert.equal(result.status, 'queued');
  assert.deepEqual(body.input_paths, args.input_paths);
  assert.equal(Object.hasOwn(body, 'media_inputs'), false);
});

test('Genjutsu dispatch rejects media paths outside the assigned task/company', async () => {
  const task = { id: 17, company_id: 8 };
  const profile = { lifecycle_status: 'company', company_id: 8 };
  const env = { MEDIA_TOOL_WORKER_URL: 'https://worker.example', MEDIA_TOOL_WORKER_TOKEN: 'token' };
  const args = { action: 'genjutsu_recast', request: 'recast', input_paths: [
    'company/9/tasks/17/123e4567-e89b-12d3-a456-426614174000/driving.mp4',
    'company/8/tasks/17/123e4567-e89b-12d3-a456-426614174001/ref.png',
  ] };
  await assert.rejects(() => dispatchMediaToolJob({ task, profile, args, files: [], env }),
    /outside this task\/company scope/);
});

test('Genjutsu media resolver verifies private task paths and returns short-lived signed URLs', async () => {
  const task = { id: 17, company_id: 8 };
  const profile = { lifecycle_status: 'company', company_id: 8 };
  const paths = [
    'company/8/tasks/17/123e4567-e89b-12d3-a456-426614174000/driving.mp4',
    'company/8/tasks/17/123e4567-e89b-12d3-a456-426614174001/character.png',
  ];
  const calls = [];
  const storageClient = { storage: { from: bucket => ({
    list: async (folder, options) => {
      calls.push({ bucket, folder, options });
      return { data: [{ name: options.search, id: 'object-id', metadata: { size: 1000, mimetype: options.search.endsWith('.mp4') ? 'video/mp4' : 'image/png' } }], error: null };
    },
    createSignedUrl: async path => ({ data: { signedUrl: 'https://supabase.example/storage/v1/object/sign/' + path + '?token=signed' }, error: null }),
  }) } };
  const result = await resolveCompanyMediaInputs({
    task, profile, inputPaths: paths, storageClient,
    env: { NEXT_PUBLIC_SUPABASE_URL: 'https://supabase.example' },
  });
  assert.equal(result.length, 2);
  assert.equal(result[0].expires_in_seconds, 1800);
  assert.equal(calls.length, 2);
  await assert.rejects(() => resolveCompanyMediaInputs({
    task, profile, inputPaths: ['company/9/tasks/17/123e4567-e89b-12d3-a456-426614174000/driving.mp4', paths[1]],
    storageClient, env: { NEXT_PUBLIC_SUPABASE_URL: 'https://supabase.example' },
  }), /outside this task\/company scope/);
});

test('company media listing returns only validated task files in upload order', async () => {
  const task = { id: 17, company_id: 8 };
  const profile = { lifecycle_status: 'company', company_id: 8 };
  const first = '123e4567-e89b-12d3-a456-426614174000';
  const second = '123e4567-e89b-12d3-a456-426614174001';
  const storageClient = { storage: { from: bucket => ({
    list: async folder => {
      if (folder === 'company/8/tasks/17') return { data: [
        { name: second, id: null }, { name: first, id: null }, { name: 'not-a-uuid', id: null },
      ], error: null };
      if (folder.endsWith('/' + first)) return { data: [
        { name: '00__source.mp4', id: 'object-1', created_at: '2026-01-02T00:00:00Z', metadata: { size: 1234, mimetype: 'video/mp4' } },
        { name: '.env', id: 'object-2', created_at: '2026-01-01T00:00:00Z', metadata: { size: 1, mimetype: 'text/plain' } },
      ], error: null };
      return { data: [
        { name: '01__reference.mp4', id: 'object-3', created_at: '2026-01-01T00:00:00Z', metadata: { size: 2345, mimetype: 'video/mp4' } },
      ], error: null };
    },
  }) } };
  const result = await listCompanyMediaFiles({ task, profile, storageClient });
  assert.equal(result.length, 2);
  assert.equal(result[0].filename, 'source.mp4');
  assert.equal(result[0].size_bytes, 1234);
  assert.equal(result[1].filename, 'reference.mp4');
  assert.equal(result[0].upload_order, 0);
  assert.equal(result[1].upload_order, 1);
  assert.equal(result[0].created_at, '2026-01-02T00:00:00Z');
});

test('Genjutsu success is rejected without a verified matching private artifact receipt', async () => {
  const task = { id: 17, company_id: 8 };
  const profile = { lifecycle_status: 'company', company_id: 8 };
  const env = { MEDIA_TOOL_WORKER_URL: 'https://worker.example', MEDIA_TOOL_WORKER_TOKEN: 'token' };
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({
    task_id: 17, company_id: 8, action: 'genjutsu_recast', status: 'succeeded',
    result: {}, artifacts: [], receipt: { verified: true, sha256: 'a'.repeat(64), size_bytes: 500 },
  }) });
  await assert.rejects(() => getMediaToolJobStatus({ task, profile, jobId: 'job_17', env, fetchImpl }),
    /without a verified private output artifact receipt/);
});

test('Genjutsu success accepts a matching verified artifact receipt', async () => {
  const task = { id: 17, company_id: 8 };
  const profile = { lifecycle_status: 'company', company_id: 8 };
  const hash = 'b'.repeat(64);
  const env = { MEDIA_TOOL_WORKER_URL: 'https://worker.example', MEDIA_TOOL_WORKER_TOKEN: 'token' };
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({
    task_id: 17, company_id: 8, action: 'genjutsu_recast', status: 'succeeded',
    result: {}, artifacts: [{ path: 'private/output.mp4', url: 'https://storage.example/signed', sha256: hash, size_bytes: 2048 }],
    receipt: { verified: true, sha256: hash, size_bytes: 2048, production_ready: true },
  }) });
  const result = await getMediaToolJobStatus({ task, profile, jobId: 'job_18', env, fetchImpl });
  assert.equal(result.status, 'succeeded');
  assert.equal(result.receipt.production_ready, true);
});

test('Genjutsu dispatch enforces worker-advertised single-reference workflow limit', async () => {
  const task = { id: 17, company_id: 8 };
  const profile = { lifecycle_status: 'company', company_id: 8 };
  const env = { MEDIA_TOOL_WORKER_URL: 'https://worker.example', MEDIA_TOOL_WORKER_TOKEN: 'token' };
  let jobSubmitted = false;
  const fetchImpl = async (url) => {
    if (url.endsWith('/v1/capabilities')) return { ok: true, status: 200, json: async () => ({
      features: ['genjutsu'], media_contract: { max_reference_inputs: 1 },
    }) };
    jobSubmitted = true;
    return { ok: true, status: 202, json: async () => ({ job_id: 'unexpected', status: 'queued' }) };
  };
  const args = { action: 'genjutsu_recast', request: 'recast', input_paths: [
    'company/8/tasks/17/123e4567-e89b-12d3-a456-426614174000/driving.mp4',
    'company/8/tasks/17/123e4567-e89b-12d3-a456-426614174001/ref-a.mp4',
    'company/8/tasks/17/123e4567-e89b-12d3-a456-426614174002/ref-b.mp4',
  ] };
  await assert.rejects(() => dispatchMediaToolJob({ task, profile, args, files: [], env, fetchImpl }),
    /supports only 1 reference input/);
  assert.equal(jobSubmitted, false);
});
