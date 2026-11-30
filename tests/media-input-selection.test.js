import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { selectMediaInput } from '../scripts/media-worker/media-input-selection.js';

test('FFmpeg selects the explicitly requested media input, not another attached file', () => {
  const root='/tmp/autopolis-job';
  const requested=path.join(root,'assets','chosen.mp4');
  const unrelated=path.join(root,'assets','other.mp4');
  assert.equal(selectMediaInput([unrelated,requested],['assets/chosen.mp4'],root,'assets'),requested);
});

test('FFmpeg accepts Windows-style separators for an explicitly requested path', () => {
  const root='/tmp/autopolis-job';
  const requested=path.join(root,'assets','chosen.mp4');
  assert.equal(selectMediaInput([requested],['assets\\chosen.mp4'],root,''),requested);
});

test('FFmpeg does not silently fall back to another media file when exact input_path is missing', () => {
  const root='/tmp/autopolis-job';
  const unrelated=path.join(root,'assets','other.mp4');
  assert.equal(selectMediaInput([unrelated],['missing.mp4'],root,'assets'),null);
});

test('FFmpeg requires an explicit input_path instead of guessing from workspace files', () => {
  const root='/tmp/autopolis-job';
  const unrelated=path.join(root,'clip.mp4');
  assert.equal(selectMediaInput([unrelated],[],root,''),null);
});

test('FFmpeg rejects input paths that escape the task workspace', () => {
  const root='/tmp/autopolis-job';
  const unrelated='/tmp/secret.mp4';
  assert.equal(selectMediaInput([unrelated],['../secret.mp4'],root,''),null);
});

test('Blender selects the exact requested scene when multiple scene files are attached', () => {
  const root='/tmp/autopolis-job';
  const blend=path.join(root,'scenes','shot.blend');
  const script=path.join(root,'scenes','other.py');
  assert.equal(selectMediaInput([script,blend],['scenes/shot.blend'],root,''),blend);
});

test('Exact input resolves under the declared project directory without selecting sibling assets', () => {
  const root='/tmp/autopolis-job';
  const selected=path.join(root,'project','assets','selected.wav');
  const unrelated=path.join(root,'project','assets','sibling.wav');
  assert.equal(selectMediaInput([unrelated,selected],['assets/selected.wav'],root,'project'),selected);
});
