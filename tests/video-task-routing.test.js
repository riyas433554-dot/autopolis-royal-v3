import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveVideoTaskInputs } from '../api/video-task-routing.js';

test('background runner resolves channel and reference persisted on a queued task', () => {
  const resolved = resolveVideoTaskInputs({
    deliverable_type: 'video',
    youtube_account_id: 'UC-selected',
    reference_url: 'https://cdn.example/reference.mp4',
  });
  assert.deepEqual(resolved, {
    youtube_account_id: 'UC-selected',
    reference_url: 'https://cdn.example/reference.mp4',
    private_render_only: false,
    ready: true,
  });
});

test('explicit run inputs override persisted video settings', () => {
  const resolved = resolveVideoTaskInputs({
    deliverable_type: 'reel',
    youtube_account_id: 'UC-old',
    reference_url: 'https://cdn.example/old.mp4',
  }, {
    youtube_account_id: 'UC-new',
    reference_url: 'https://cdn.example/new.mp4',
  });
  assert.equal(resolved.youtube_account_id, 'UC-new');
  assert.equal(resolved.reference_url, 'https://cdn.example/new.mp4');
  assert.equal(resolved.ready, true);
});

test('original video tasks need a channel but do not require a reference clip', () => {
  const resolved = resolveVideoTaskInputs({
    title: 'Produce and publish YouTube Short #2',
    description: 'Create an original short with a script and original scenes.',
    deliverable_type: 'video',
    youtube_account_id: 'UC-selected',
  });
  assert.equal(resolved.ready, true);
  assert.equal(resolved.reference_url, '');
});

test('reference-matched video tasks require both a channel and reference clip', () => {
  const task = {
    title: 'Reference-matched public YouTube launch short',
    description: 'Use the owner-supplied direct public HTTPS MP4 reference.',
    deliverable_type: 'video',
    youtube_account_id: 'UC-selected',
  };
  assert.equal(resolveVideoTaskInputs(task).ready, false);
  assert.equal(resolveVideoTaskInputs({ ...task, reference_url: 'https://cdn.example/reference.mp4' }).ready, true);
  assert.equal(resolveVideoTaskInputs({ ...task, youtube_account_id: '' , reference_url: 'https://cdn.example/reference.mp4' }).ready, false);
});

test('non-video tasks do not require video publishing settings', () => {
  assert.equal(resolveVideoTaskInputs({ deliverable_type: 'report' }).ready, true);
});
