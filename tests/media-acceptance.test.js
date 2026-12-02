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

test('generic task types with Blender, audio or playable game briefs still require the matching preview', () => {
  const blender = { deliverable_type: 'report', status: 'awaiting_review', title: 'Blender scene render', result: 'AUTOPOLIS_PREVIEW:image|https://cdn.example/scene.png' };
  const audio = { deliverable_type: 'report', status: 'awaiting_review', title: 'Audio SFX', result: 'AUTOPOLIS_PREVIEW:audio|https://cdn.example/sfx.mp3' };
  const game = { deliverable_type: 'report', status: 'awaiting_review', title: 'Game preview build', result: 'AUTOPOLIS_PREVIEW:playable|https://preview.example/game' };
  assert.equal(canPassMediaTask(blender, null).allowed, true);
  assert.equal(canPassMediaTask(audio, null).allowed, true);
  assert.equal(canPassMediaTask(game, null).allowed, true);
  assert.equal(canPassMediaTask({ ...audio, result: 'Report only' }, null).allowed, false);
});

test('VFX and CGI can pass only with a visible interactive visual preview', () => {
  const vfx = { deliverable_type: 'vfx', status: 'awaiting_review', result: 'AUTOPOLIS_PREVIEW:interactive|https://preview.example/vfx' };
  const cgi = { deliverable_type: 'cgi', status: 'awaiting_review', result: 'AUTOPOLIS_PREVIEW:interactive|https://preview.example/cgi' };
  assert.equal(canPassMediaTask(vfx, null).allowed, true);
  assert.equal(canPassMediaTask(cgi, null).allowed, true);
});

test('design task becomes preview-gated when its brief names Blender, VFX, CGI or a 3D scene', () => {
  assert.equal(requiresPreviewReview({ deliverable_type: 'design', title: 'Blender scene render' }), true);
  assert.equal(requiresPreviewReview({ deliverable_type: 'design', title: 'Logo design' }), false);
  assert.equal(canPassMediaTask({ deliverable_type: 'design', title: 'CGI shot', result: 'No preview' }, null).allowed, false);
});
