import test from 'node:test';
import assert from 'node:assert/strict';
import { invalidateDownstreamHandoffs } from '../api/task-handoff-invalidation.js';

function fakeSupabase(rows) {
  return {
    from(table) {
      assert.equal(table, 'task_dependencies');
      let filters = [];
      let patch = null;
      const query = {
        select() { return query; },
        eq(key, value) { filters.push([key, value]); return query; },
        in(key, values) { filters.push([key, values]); return query; },
        update(value) { patch = value; return query; },
        then(resolve, reject) {
          try {
            const matches = rows.filter(row => filters.every(([key, value]) => Array.isArray(value) ? value.includes(row[key]) : row[key] === value));
            if (patch) {
              for (const row of matches) Object.assign(row, patch);
              resolve({ data: matches, error: null });
            } else {
              resolve({ data: matches, error: null });
            }
          } catch (error) {
            reject(error);
          }
        },
      };
      return query;
    },
  };
}

test('invalidates accepted and submitted handoffs transitively but preserves the newly submitted edge', async () => {
  const rows = [
    { id: 1, task_id: 2, depends_on_task_id: 1, handoff_status: 'submitted' },
    { id: 2, task_id: 3, depends_on_task_id: 2, handoff_status: 'accepted' },
    { id: 3, task_id: 4, depends_on_task_id: 3, handoff_status: 'submitted' },
  ];
  await invalidateDownstreamHandoffs(fakeSupabase(rows), 1, 'artifact changed', 1);
  assert.equal(rows[0].handoff_status, 'submitted');
  assert.equal(rows[1].handoff_status, 'stale');
  assert.equal(rows[2].handoff_status, 'stale');
  assert.equal(rows[2].rejection_reason, 'artifact changed');
});

test('requeue invalidation marks the producer handoff and downstream accepted work stale', async () => {
  const rows = [
    { id: 1, task_id: 2, depends_on_task_id: 1, handoff_status: 'accepted' },
    { id: 2, task_id: 3, depends_on_task_id: 2, handoff_status: 'accepted' },
  ];
  await invalidateDownstreamHandoffs(fakeSupabase(rows), 1, 'producer requeued');
  assert.deepEqual(rows.map(row => row.handoff_status), ['stale', 'stale']);
});

test('does not overwrite a concurrently rejected handoff while invalidating stale accepted/submitted edges', async () => {
  const rows = [
    { id: 1, task_id: 2, depends_on_task_id: 1, handoff_status: 'accepted' },
    { id: 2, task_id: 3, depends_on_task_id: 1, handoff_status: 'rejected' },
    { id: 3, task_id: 4, depends_on_task_id: 1, handoff_status: 'submitted' },
  ];
  await invalidateDownstreamHandoffs(fakeSupabase(rows), 1, 'artifact changed');
  assert.deepEqual(rows.map(row => row.handoff_status), ['stale', 'rejected', 'stale']);
});
