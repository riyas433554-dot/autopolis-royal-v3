import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dispatchMediaToolJob,
  getMediaToolchainStatus,
  getMediaToolJobStatus,
  sanitizeMediaArtifactBundle,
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
  assert.throws(() => validateMediaToolRequest({ action: 'genjutsu_recast', request: 'recast subject', input_paths: ['media/drive.mp4'] }), /one driving video and 1–5 character reference images/);
  assert.throws(() => validateMediaToolRequest({ action: 'genjutsu_recast', request: 'recast subject', input_paths: ['media/ref.png', 'media/drive.mp4'] }), /must start with MP4/);
  assert.throws(() => validateMediaToolRequest({ action: 'genjutsu_recast', request: 'recast subject', input_paths: ['media/drive.mp4', 'media/ref.svg'] }), /followed by PNG/);
  assert.throws(() => validateMediaToolRequest({ action: 'genjutsu_recast', request: 'recast subject', input_paths: ['media/drive.mp4', ...Array.from({ length: 6 }, (_, i) => 'media/ref' + i + '.png')] }), /one driving video and 1–5 character reference images/);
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


test('Genjutsu recast dispatch requires an advertised feature and sends staged media paths', async () => {
  const task = { id: 17, company_id: 8 };
  const profile = { lifecycle_status: 'company', company_id: 8 };
  const env = { MEDIA_TOOL_WORKER_URL: 'https://worker.example', MEDIA_TOOL_WORKER_TOKEN: 'token' };
  let body;
  const fetchImpl = async (url, options) => {
    if (url.endsWith('/v1/capabilities')) {
      return { ok: true, status: 200, json: async () => ({ features: ['genjutsu'] }) };
    }
    body = JSON.parse(options.body);
    return { ok: true, status: 202, json: async () => ({ job_id: 'genjutsu-job-1', status: 'queued' }) };
  };
  const result = await dispatchMediaToolJob({
    task, profile, env, fetchImpl,
    files: [{ path: 'project/shot-notes.md', content: 'short recast test' }],
    args: {
      action: 'genjutsu_recast',
      request: 'Recast the performer, preserve source motion and original audio. Create a short preview only.',
      project_path: 'project',
      input_paths: ['media/driving.mp4', 'media/character-reference.png'],
    },
  });
  assert.equal(result.feature, 'genjutsu');
  assert.equal(result.status, 'queued');
  assert.equal(body.action, 'genjutsu_recast');
  assert.deepEqual(body.input_paths, ['media/driving.mp4', 'media/character-reference.png']);
});
