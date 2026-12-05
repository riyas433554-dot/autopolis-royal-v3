import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveVideoTaskInputs } from '../api/video-task-routing.js';

test('allows an explicitly private video render without a connected YouTube account', () => {
  const result = resolveVideoTaskInputs({
    deliverable_type: 'video',
    title: 'Autopolis cinematic short (private render)',
    description: 'Render a private preview only. Do not publish.',
    youtube_account_id: null,
    reference_url: null,
  });
  assert.equal(result.ready, true);
  assert.equal(result.private_render_only, true);
  assert.equal(result.youtube_account_id, '');
});

test('does not allow a public video task without a selected account', () => {
  const result = resolveVideoTaskInputs({
    deliverable_type: 'video',
    title: 'Autopolis public launch video',
    description: 'Publish to the selected channel.',
  });
  assert.equal(result.ready, false);
  assert.equal(result.private_render_only, false);
});

test('keeps reference-matched public video requirements when an account is selected', () => {
  const task = {
    deliverable_type: 'video',
    title: 'Reference-matched video',
    description: 'Use the owner-supplied direct public https mp4 reference.',
  };
  assert.equal(resolveVideoTaskInputs(task, { youtube_account_id: 'channel-1' }).ready, false);
  assert.equal(resolveVideoTaskInputs(task, {
    youtube_account_id: 'channel-1',
    reference_url: 'https://example.com/reference.mp4',
  }).ready, true);
});


import { resolveVideoPipeline } from '../api/video-task-routing.js';

test('routes anime tasks to the Wan ZeroGPU lane', () => {
  const route = resolveVideoPipeline({ deliverable_type: 'anime', title: 'Anime short' });
  assert.equal(route.pipeline, 'anime');
  assert.equal(route.engine, 'wan-zerogpu');
  assert.equal(route.provider_policy, 'free_self_hosted_only');
  assert.equal(route.allow_paid_providers, false);
});

test('routes 3D and Blender tasks to Blender instead of the anime lane', () => {
  const route = resolveVideoPipeline({ deliverable_type: '3d', title: 'Product turntable' });
  assert.equal(route.pipeline, '3d');
  assert.equal(route.engine, 'blender');
});

test('routes explainer and talking-head briefs to their specialist lanes', () => {
  assert.equal(resolveVideoPipeline({ deliverable_type: 'video', title: 'Animated explainer with diagrams' }).engine, 'ffmpeg-motion-graphics');
  assert.equal(resolveVideoPipeline({ deliverable_type: 'video', title: 'Talking head presenter' }).engine, 'liveportrait-not-yet-integrated');
});

test('explicit pipeline selection takes precedence over keyword detection', () => {
  const route = resolveVideoPipeline({
    deliverable_type: 'video',
    video_pipeline: 'cinematic',
    title: 'Anime character in a city',
  });
  assert.equal(route.pipeline, 'cinematic');
  assert.equal(route.engine, 'configured-free-video-provider');
});

test('unknown pipeline values fail closed to the default cinematic lane', () => {
  const route = resolveVideoPipeline({ deliverable_type: 'video', video_pipeline: 'paid-api' });
  assert.equal(route.pipeline, 'cinematic');
  assert.equal(route.allow_paid_providers, false);
});

test('routes existing-footage editing requests to FFmpeg', () => {
  const route = resolveVideoPipeline({
    deliverable_type: 'video',
    title: 'Editing task',
    description: 'Assemble existing clips into a finished video',
  });
  assert.equal(route.pipeline, 'editing');
  assert.equal(route.engine, 'ffmpeg-source-editor-not-yet-integrated');
});
