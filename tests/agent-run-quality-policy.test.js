import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../api/agent-run.js', import.meta.url), 'utf8');

test('company execution prompt enforces reference-led professional media quality', () => {
  assert.match(source, /owner-provided reference clips\/images as the visual quality target/);
  assert.match(source, /shot plan, intentional camera and lighting/);
  assert.match(source, /inspect the final encoded file for glitches, black frames, clipping, sync and resolution/);
});

test('company execution prompt requires domain-specific verification and honest limits', () => {
  assert.match(source, /Blender\/3D: validate scene and assets/);
  assert.match(source, /Godot\/games: create a playable project/);
  assert.match(source, /Vyom Construction\/engineering: use traceable dimensions/);
  assert.match(source, /Academy\/training: teach from reliable sources/);
  assert.match(source, /Any critical category below 4 is not production-ready/);
  assert.match(source, /exact bottleneck instead of silently lowering quality/);
});
