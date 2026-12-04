import test from 'node:test';
import assert from 'node:assert/strict';
import { selectTasksForWorker, filterTasksByWorkerSlot, isMaintenanceWorker } from '../team-dispatch.js';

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


test('each of the 60 worker IDs receives only its matching lane', () => {
  const tasks = Array.from({ length: 60 }, (_, worker_slot) => ({ id: worker_slot + 1, worker_slot }));
  for (let workerId = 0; workerId < 60; workerId += 1) {
    assert.deepEqual(selectTasksForWorker(tasks, workerId), [tasks[workerId]]);
  }
});

test('worker IDs outside the configured 0..59 range are rejected', () => {
  const tasks = [{ id: 1, worker_slot: 60 }];
  for (const workerId of [-1, 60, 100, 3.5, Number.NaN]) {
    assert.deepEqual(selectTasksForWorker(tasks, workerId), []);
  }
});

test('invalid task slots are never eligible for any worker', () => {
  const invalid = [-1, 60, 100, 3.5, '5', 'bad'];
  const tasks = invalid.map((worker_slot, index) => ({ id: index + 1, worker_slot }));
  for (let workerId = 0; workerId < 60; workerId += 1) {
    assert.deepEqual(selectTasksForWorker(tasks, workerId), []);
  }
});

test('duplicate lane tasks preserve queue order without leaking to other workers', () => {
  const tasks = [
    { id: 1, worker_slot: 7 },
    { id: 2, worker_slot: 3 },
    { id: 3, worker_slot: 7 },
    { id: 4, worker_slot: 7 },
  ];
  assert.deepEqual(selectTasksForWorker(tasks, 7), [tasks[0], tasks[2], tasks[3]]);
  assert.deepEqual(selectTasksForWorker(tasks, 3), [tasks[1]]);
});

test('non-array task input safely returns an empty lane', () => {
  assert.deepEqual(selectTasksForWorker(null, 0), []);
  assert.deepEqual(selectTasksForWorker({}, 0), []);
});


test('queue query is filtered to one worker lane before applying its limit', () => {
  const calls = [];
  const query = {
    eq(column, value) { calls.push(['eq', column, value]); return this; },
    or(expression) { calls.push(['or', expression]); return this; },
  };
  assert.equal(filterTasksByWorkerSlot(query, 0), query);
  assert.deepEqual(calls, [['or', 'worker_slot.is.null,worker_slot.eq.0']]);
  calls.length = 0;
  filterTasksByWorkerSlot(query, 37);
  assert.deepEqual(calls, [['eq', 'worker_slot', 37]]);
});

test('invalid worker IDs produce an empty impossible lane filter', () => {
  for (const workerId of [-1, 60, 100, 1.5, Number.NaN]) {
    const calls = [];
    const query = { eq(column, value) { calls.push([column, value]); return this; } };
    filterTasksByWorkerSlot(query, workerId);
    assert.deepEqual(calls, [['worker_slot', -1]]);
  }
});


test('only worker zero performs global stale-lease and team-failure maintenance', () => {
  assert.equal(isMaintenanceWorker(0), true);
  for (let workerId = 1; workerId < 60; workerId += 1) {
    assert.equal(isMaintenanceWorker(workerId), false);
  }
  for (const workerId of [-1, 60, 100, 'invalid']) {
    assert.equal(isMaintenanceWorker(workerId), false);
  }
});


test('string zero selects the maintenance worker but invalid strings do not', () => {
  assert.equal(isMaintenanceWorker('0'), true);
  assert.equal(isMaintenanceWorker('zero'), false);
});
