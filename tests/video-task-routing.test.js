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

test('video tasks remain ineligible for background execution until both inputs are saved', () => {
  assert.equal(resolveVideoTaskInputs({ deliverable_type: 'video' }).ready, false);
  assert.equal(resolveVideoTaskInputs({ deliverable_type: 'video', youtube_account_id: 'UC-one' }).ready, false);
  assert.equal(resolveVideoTaskInputs({ deliverable_type: 'video', reference_url: 'https://cdn.example/ref.mp4' }).ready, false);
});

test('non-video tasks do not require video publishing settings', () => {
  assert.equal(resolveVideoTaskInputs({ deliverable_type: 'report' }).ready, true);
});
