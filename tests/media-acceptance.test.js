import test from 'node:test';
import assert from 'node:assert/strict';
import { extractPreviewEvidence, requiresPreviewReview, canPassMediaTask } from '../api/media-acceptance.js';

test('video cannot pass until a real published YouTube job is confirmed', () => {
  const task = { deliverable_type: 'video', status: 'awaiting_review', result: 'Script ready' };
  assert.equal(canPassMediaTask(task, null).allowed, false);
  assert.equal(canPassMediaTask(task, { status: 'ready', provider_url: 'https://youtube.com/watch?v=abc', provider_video_id: 'abc', published_at: null }).allowed, false);
  assert.deepEqual(canPassMediaTask(task, { status: 'published', provider_url: 'https://www.youtube.com/watch?v=abc', provider_video_id: 'abc', published_at: '2026-12-02T10:00:00Z' }), {
    allowed: true, preview_url: 'https://www.youtube.com/watch?v=abc', preview_kind: 'video',
  });
});

test('game needs a playable preview, not a source file or report', () => {
  const task = { deliverable_type: 'game', status: 'awaiting_review', result: 'Game code completed.' };
  assert.equal(canPassMediaTask(task, null).allowed, false);
  const withPreview = { ...task, result: task.result + '\n\nAUTOPOLIS_PREVIEW:playable|https://preview.example/game' };
  assert.deepEqual(canPassMediaTask(withPreview, null), {
    allowed: true, preview_url: 'https://preview.example/game', preview_kind: 'playable',
  });
});

test('audio needs an audio preview and creative scenes need visual preview evidence', () => {
  assert.equal(canPassMediaTask({ deliverable_type: 'audio', result: 'Voice script.' }, null).allowed, false);
  assert.equal(canPassMediaTask({ deliverable_type: 'audio', status: 'awaiting_review', result: 'AUTOPOLIS_PREVIEW:audio|https://cdn.example/demo.mp3' }, null).allowed, true);
  assert.equal(canPassMediaTask({ deliverable_type: 'blender', result: 'Scene report.' }, null).allowed, false);
  assert.equal(canPassMediaTask({ deliverable_type: 'vfx', status: 'awaiting_review', result: 'AUTOPOLIS_PREVIEW:video|https://cdn.example/final.mp4' }, null).allowed, true);
});

test('preview evidence rejects non-HTTPS, credentials, localhost and mismatched kinds', () => {
  assert.equal(extractPreviewEvidence('AUTOPOLIS_PREVIEW:audio|http://example.com/a.mp3'), null);
  assert.equal(extractPreviewEvidence('AUTOPOLIS_PREVIEW:audio|https://user:pass@example.com/a.mp3'), null);
  assert.equal(extractPreviewEvidence('AUTOPOLIS_PREVIEW:audio|https://localhost/a.mp3'), null);
  assert.equal(canPassMediaTask({ deliverable_type: 'audio', result: 'AUTOPOLIS_PREVIEW:image|https://cdn.example/a.png' }, null).allowed, false);
});

test('design task becomes preview-gated when its brief names Blender, VFX, CGI or a 3D scene', () => {
  assert.equal(requiresPreviewReview({ deliverable_type: 'design', title: 'Blender scene render' }), true);
  assert.equal(requiresPreviewReview({ deliverable_type: 'design', title: 'Logo design' }), false);
  assert.equal(canPassMediaTask({ deliverable_type: 'design', title: 'CGI shot', result: 'No preview' }, null).allowed, false);
});
