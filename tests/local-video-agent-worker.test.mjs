import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assertLocalRuntime, processLocalJobs, validateJobs, validateSceneSource } from '../tools/local-video-agent-worker.mjs';

const config = { provider: 'custom', apiKey: 'local-test-key', model: 'auto', endpoint: 'http://localhost:3001/v1/chat/completions' };

test('local worker accepts FreeLLMAPI localhost vision routing', () => {
  assert.equal(assertLocalRuntime(config).model, 'auto');
});

test('local worker rejects remote endpoint and non-auto model', () => {
  assert.throws(() => assertLocalRuntime({ ...config, endpoint: 'https://api.example.com/v1/chat/completions' }), /localhost:3001/);
  assert.throws(() => assertLocalRuntime({ ...config, model: 'text-only' }), /AUTOPOLIS_LLM_MODEL=auto/);
  assert.throws(() => assertLocalRuntime({ ...config, apiKey: '' }), /unified API key/);
});

test('bundle validation requires artist and reviewer jobs for every shot', () => {
  assert.throws(() => validateJobs([{ shot_id: 'shot-01', input: { action: 'scene_artist', current_scene_py: 'x' } }]), /Reviewer job missing/);
  const groups = validateJobs([
    { shot_id: 'shot-01', input: { action: 'scene_artist', current_scene_py: 'base scene' } },
    { shot_id: 'shot-01', input: { action: 'reviewer', still_path: '/tmp/still.png' } },
  ]);
  assert.equal(groups.length, 1);
});

test('Scene Artist source must preserve asset import and progressive-step contracts', () => {
  const good = 'AUTOPOLIS_ASSET_MANIFEST bpy.ops.import_scene.gltf step=args[3] mist.hide_render';
  assert.equal(validateSceneSource(good), good);
  assert.throws(() => validateSceneSource('import bpy'), /Poly Haven/);
  assert.throws(() => validateSceneSource(good + '\nimport urllib.request'), /forbidden/);
});

test('local worker writes a bundle and a call receipt without persisting the key', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'local-video-agent-'));
  const still = path.join(root, 'still.png');
  await fs.writeFile(still, Buffer.from([137, 80, 78, 71]));
  const jobs = [
    { shot_id: 'shot-01', input: { action: 'scene_artist', current_scene_py: 'base' } },
    { shot_id: 'shot-01', input: { action: 'reviewer', still_path: still } },
  ];
  const manifest = await processLocalJobs(jobs, path.join(root, 'bundle'), config, async input => input.action === 'scene_artist'
    ? { available: true, source: 'AUTOPOLIS_ASSET_MANIFEST bpy.ops.import_scene.gltf step=args[3] mist.hide_render', runtime: { model: 'auto' } }
    : { available: true, review: { approved: true, issues: [], fixes: [], score: 90 }, runtime: { model: 'auto', image_input: true } });
  assert.equal(manifest.status, 'ready_for_local_bundle_consumption');
  assert.equal(manifest.scene_artist_calls, 1);
  assert.equal(manifest.reviewer_calls, 1);
  assert.equal(manifest.api_key_persisted, false);
  const scene = await fs.readFile(path.join(root, 'bundle', 'shot-01', 'scene.py'), 'utf8');
  const receipt = JSON.parse(await fs.readFile(path.join(root, 'bundle', 'manifest.json'), 'utf8'));
  assert.match(scene, /bpy\.ops\.import_scene\.gltf/);
  assert.equal(receipt.calls.length, 2);
  await fs.rm(root, { recursive: true, force: true });
});

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('local image smoke command is syntax-valid and defaults to FreeLLMAPI localhost', async () => {
  const script = fileURLToPath(new URL('../tools/manual/vision-provider-smoke.mjs', import.meta.url));
  const result = spawnSync(process.execPath, ['--check', script], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const source = await fs.readFile(script, 'utf8');
  assert.match(source, /localhost:3001\/v1\/chat\/completions/);
  assert.match(source, /FREELLMAPI_API_KEY/);
});
