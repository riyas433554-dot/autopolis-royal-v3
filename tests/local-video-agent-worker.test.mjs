import test from 'node:test';
import assert from 'node:assert/strict';
import { assertLocalRuntime, validateJobs, validateSceneSource } from '../tools/local-video-agent-worker.mjs';

const localConfig = {
  provider: 'custom',
  apiKey: 'freellmapi-test-key',
  model: 'auto',
  endpoint: 'http://localhost:3001/v1/chat/completions',
};

test('local worker accepts the FreeLLMAPI localhost vision route', () => {
  assert.equal(assertLocalRuntime(localConfig).model, 'auto');
});

test('local worker rejects a remote endpoint to prevent CI/Render localhost assumptions', () => {
  assert.throws(() => assertLocalRuntime({ ...localConfig, endpoint: 'https://api.example.com/v1/chat/completions' }), /localhost:3001/);
});

test('local worker requires auto vision routing and a unified key', () => {
  assert.throws(() => assertLocalRuntime({ ...localConfig, model: 'text-only-model' }), /model=auto/);
  assert.throws(() => assertLocalRuntime({ ...localConfig, apiKey: '' }), /unified API key/);
});

test('scene bundle requires both Scene Artist and Reviewer for every shot', () => {
  assert.throws(() => validateJobs([
    { shot_id: 'shot-01', input: { action: 'scene_artist' } },
  ]), /Reviewer job missing/);
  const groups = validateJobs([
    { shot_id: 'shot-01', input: { action: 'scene_artist' } },
    { shot_id: 'shot-01', input: { action: 'reviewer', still_path: '/tmp/still.png' } },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].shot_id, 'shot-01');
});

test('Scene Artist output must preserve imported CC0 assets and progressive-step contract', () => {
  const good = 'import bpy\nAUTOPOLIS_ASSET_MANIFEST\nbpy.ops.import_scene.gltf\nstep=args[3]\nmist.hide_render';
  assert.equal(validateSceneSource(good), good);
  assert.throws(() => validateSceneSource('import bpy\n# no imported assets'), /Poly Haven/);
  assert.throws(() => validateSceneSource(good + '\nimport urllib.request'), /forbidden/);
});
