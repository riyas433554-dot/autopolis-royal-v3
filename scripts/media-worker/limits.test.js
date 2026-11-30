import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveWorkerLimits } from './limits.js';

test('worker defaults to a small bounded pool', () => {
  assert.deepEqual(resolveWorkerLimits({}), { slots: 2, maxJobs: 2 });
});

test('worker settings cannot exceed the budget-safe hard caps', () => {
  assert.deepEqual(resolveWorkerLimits({ MEDIA_WORKER_SLOTS: '4', MEDIA_WORKER_MAX_JOBS: '4' }), { slots: 2, maxJobs: 2 });
});

test('worker accepts smaller positive overrides', () => {
  assert.deepEqual(resolveWorkerLimits({ MEDIA_WORKER_SLOTS: '1', MEDIA_WORKER_MAX_JOBS: '1' }), { slots: 1, maxJobs: 1 });
});
