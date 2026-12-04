'use strict';
import test from 'node:test';
import assert from 'node:assert/strict';
import { decompose } from './index.js';

test('rejects non-string and null input', () => {
  for (const input of [null, undefined, 12, {}, []]) assert.throws(() => decompose(input), TypeError);
});

test('whitespace-only input returns no steps but preserves normalized options', () => {
  const result = decompose('  \n \t ', { maxDepth: 2, maxSteps: 9 });
  assert.deepEqual(result.steps, []);
  assert.equal(result.depth, 0);
  assert.equal(result.maxDepth, 2);
  assert.equal(result.maxSteps, 9);
  assert.equal(result.recursive, true);
  assert.equal(result.truncated, false);
});

test('null options returns all documented defaults', () => {
  const result = decompose('a\nb\nc', null);
  assert.equal(result.maxDepth, 0);
  assert.equal(result.maxSteps, 64);
  assert.equal(result.recursive, false);
});

test('options must be an object and recursive must be boolean', () => {
  for (const options of [1, 'x', [], false]) assert.throws(() => decompose('x', options), TypeError);
  assert.throws(() => decompose('x', { recursive: 'false' }), TypeError);
});

test('maxDepth and maxSteps enforce integer bounds', () => {
  for (const maxDepth of [-1, 1.5, 17, NaN]) assert.throws(() => decompose('x', { maxDepth }), TypeError);
  for (const maxSteps of [0, 1.5, 1025, Infinity]) assert.throws(() => decompose('x', { maxSteps }), TypeError);
  assert.doesNotThrow(() => decompose('x', { maxDepth: 16, maxSteps: 1024 }));
});

test('non-recursive mode treats each nonblank line as one top-level step', () => {
  const result = decompose('Build API\n  Write tests  ', { recursive: false, maxDepth: 4 });
  assert.deepEqual(result.steps.map(step => step.description), ['Build API', 'Write tests']);
  assert.ok(result.steps.every(step => step.depth === 0 && step.parentId === null));
});

test('recursive mode builds explicit parent-child paths using > separator', () => {
  const result = decompose('Build > API > Auth\nBuild > API > Tests', { maxDepth: 2 });
  assert.deepEqual(result.steps.map(step => step.description), ['Build', 'API', 'Auth', 'Tests']);
  assert.equal(result.steps[1].parentId, result.steps[0].id);
  assert.equal(result.steps[2].parentId, result.steps[1].id);
  assert.equal(result.steps[3].parentId, result.steps[1].id);
  assert.equal(result.depth, 2);
});

test('recursive depth is bounded by maxDepth', () => {
  const result = decompose('A > B > C > D', { maxDepth: 1 });
  assert.deepEqual(result.steps.map(step => step.description), ['A', 'B']);
  assert.equal(result.depth, 1);
});

test('maxSteps bounds output and reports truncation', () => {
  const result = decompose('A\nB\nC', { maxSteps: 2 });
  assert.equal(result.steps.length, 2);
  assert.equal(result.truncated, true);
});

test('IDs use SHA-256 and remain deterministic', () => {
  const a = decompose('A > B\nA > C', { maxDepth: 2 });
  const b = decompose('A > B\nA > C', { maxDepth: 2 });
  assert.deepEqual(a.steps, b.steps);
  assert.ok(a.steps.every(step => /^[a-f0-9]{64}$/.test(step.id)));
});

test('repeated paths are deduplicated deterministically', () => {
  const result = decompose('A > B\nA > B', { maxDepth: 2 });
  assert.deepEqual(result.steps.map(step => step.description), ['A', 'B']);
});

test('empty input returns normalized defaults', () => {
  const result = decompose('', null);
  assert.deepEqual(result.steps, []);
  assert.equal(result.recursive, false);
  assert.equal(result.truncated, false);
});

test('depth truncation is reported', () => {
  const result = decompose('A > B > C', { maxDepth: 1 });
  assert.equal(result.truncated, true);
});


test('canonically equivalent Unicode input normalizes to the same ID', () => {
  const nfc = decompose('Café');
  const nfd = decompose('Cafe\u0301');
  assert.equal(nfc.steps[0].id, nfd.steps[0].id);
  assert.equal(nfd.steps[0].description, 'Café');
});

test('escaped hierarchy separator remains literal text', () => {
  const result = decompose('Price \\> $100 > Apply discount', { maxDepth: 2 });
  assert.deepEqual(result.steps.map(step => step.description), ['Price > $100', 'Apply discount']);
});

test('empty hierarchy segments are rejected instead of silently collapsed', () => {
  for (const input of ['> A', 'A >', 'A >> B']) {
    assert.throws(() => decompose(input, { recursive: true, maxDepth: 2 }), TypeError);
  }
});

test('input length is bounded before parsing', () => {
  assert.throws(() => decompose('x'.repeat(100001)), RangeError);
});

test('maxDepth zero with recursive true keeps only root and reports truncation', () => {
  const result = decompose('A > B', { maxDepth: 0, recursive: true });
  assert.deepEqual(result.steps.map(step => step.description), ['A']);
  assert.equal(result.truncated, true);
});
