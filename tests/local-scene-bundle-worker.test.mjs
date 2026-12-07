import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../tools/local-scene-bundle-worker.mjs', import.meta.url));

test('local scene worker is syntax-valid and dispatches a bundle with bounded vision review', () => {
  const syntax = spawnSync(process.execPath, ['--check', script], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr || syntax.stdout);
  const source = readFileSync(script, 'utf8');
  assert.match(source, /\/v1\/models/);
  assert.match(source, /scene-runs\//);
  assert.match(source, /A push to scene-runs/);
  assert.match(source, /run', 'watch'/);
  assert.match(source, /run', 'download'/);
  assert.match(source, /iteration <= 3/);
  assert.match(source, /corrections === 0/);
  assert.match(source, /review-loops/);
  assert.match(source, /api_key_persisted: false/);
});
