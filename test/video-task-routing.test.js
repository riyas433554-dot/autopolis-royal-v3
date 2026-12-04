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
