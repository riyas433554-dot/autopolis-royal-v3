import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideoRenderPayload, dispatchVideoRender } from '../api/video-renderer.js';

test('render payload carries the selected specialist engine and blocks paid providers', () => {
  const payload = buildVideoRenderPayload({
    task: { id: 42, deliverable_type: 'video', video_pipeline: '3d', title: 'Product turntable', description: 'Render a 3D product turntable' },
    result: 'A rotating product on a clean studio background',
  });
  assert.equal(payload.video_pipeline, '3d');
  assert.equal(payload.render_engine, 'blender');
  assert.equal(payload.provider_policy, 'free_self_hosted_only');
  assert.equal(payload.allow_paid_providers, false);
});

test('renderer dispatch accepts a manual GPU handoff only when explicitly confirmed', async () => {
  const result = await dispatchVideoRender({
    task: { id: 43, deliverable_type: 'anime', title: 'Anime shot', description: 'Private render' },
    result: 'An original anime scene',
    env: { VIDEO_RENDERER_URL: 'https://renderer.example', VIDEO_RENDERER_TOKEN: 'test-token' },
    fetchImpl: async (_url, options) => {
      const payload = JSON.parse(options.body);
      assert.equal(payload.render_engine, 'colab-manual-gpu-wan21');
      assert.equal(payload.allow_paid_providers, false);
      return { ok: true, json: async () => ({ job_id: 'job-43', status: 'awaiting_manual_gpu', provider: 'colab-wan21-manual', provider_mode: 'manual' }) };
    },
  });
  assert.equal(result.provider_mode, 'manual');
  assert.equal(result.manual_action_required, true);
});

test('renderer dispatch rejects missing provider mode instead of assuming it is free', async () => {
  await assert.rejects(() => dispatchVideoRender({
    task: { id: 44, deliverable_type: 'video', title: 'Generic video', description: 'Private render' },
    result: 'A generic video script',
    env: { VIDEO_RENDERER_URL: 'https://renderer.example', VIDEO_RENDERER_TOKEN: 'test-token' },
    fetchImpl: async () => ({ ok: true, json: async () => ({ job_id: 'job-44', provider: 'external' }) }),
  }), /must confirm provider_mode/);
});

test('renderer dispatch rejects a paid provider even if it returns a job id', async () => {
  await assert.rejects(() => dispatchVideoRender({
    task: { id: 45, deliverable_type: 'video', title: 'Generic video', description: 'Private render' },
    result: 'A generic video script',
    env: { VIDEO_RENDERER_URL: 'https://renderer.example', VIDEO_RENDERER_TOKEN: 'test-token' },
    fetchImpl: async () => ({ ok: true, json: async () => ({ job_id: 'job-45', provider: 'paid-api', provider_mode: 'free', paid_provider_used: true }) }),
  }), /paid provider usage/);
});
