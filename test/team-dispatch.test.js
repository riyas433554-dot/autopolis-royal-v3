import test from 'node:test';
import assert from 'node:assert/strict';
import { selectTasksForWorker } from '../team-dispatch.js';

test('worker receives only tasks assigned to its stable slot', () => {
  const tasks = [
    { id: 1, worker_slot: 0 },
    { id: 2, worker_slot: 1 },
    { id: 3, worker_slot: 2 },
  ];

  assert.deepEqual(selectTasksForWorker(tasks, 1), [{ id: 2, worker_slot: 1 }]);
});

test('unassigned legacy tasks are consumed only by worker zero', () => {
  const tasks = [{ id: 1, worker_slot: null }, { id: 2 }];

  assert.deepEqual(selectTasksForWorker(tasks, 0), tasks);
  assert.deepEqual(selectTasksForWorker(tasks, 1), []);
});

test('invalid worker slots do not receive work', () => {
  assert.deepEqual(selectTasksForWorker([{ id: 1, worker_slot: 0 }], -1), []);
  assert.deepEqual(selectTasksForWorker([{ id: 1, worker_slot: 0 }], 'not-a-number'), []);
});
