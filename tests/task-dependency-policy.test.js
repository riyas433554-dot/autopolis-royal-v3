import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateTaskGraph,
  evaluateTaskReadiness,
  getDownstreamTaskIds,
  validateArtifactEvidence,
} from '../api/task-dependency-policy.js';

const tasks = [
  { id: 'brief', status: 'done' },
  { id: 'asset', status: 'done' },
  { id: 'edit', status: 'queued' },
  { id: 'qc', status: 'queued' },
];
const deps = [
  { task_id: 'asset', depends_on_task_id: 'brief', accepted: true },
  { task_id: 'edit', depends_on_task_id: 'asset', accepted: true },
  { task_id: 'qc', depends_on_task_id: 'edit', accepted: false },
];

test('orders a valid dependency graph upstream to downstream', () => {
  const result = validateTaskGraph(tasks, deps);
  assert.equal(result.ok, true);
  assert.deepEqual(result.topological_order, ['brief', 'asset', 'edit', 'qc']);
});

test('rejects missing dependencies and cycles', () => {
  assert.equal(validateTaskGraph(tasks, [{ task_id: 'asset', depends_on_task_id: 'missing' }]).ok, false);
  assert.equal(validateTaskGraph(tasks, [
    { task_id: 'asset', depends_on_task_id: 'edit' },
    { task_id: 'edit', depends_on_task_id: 'asset' },
  ]).errors.some((error) => error.code === 'cycle'), true);
});

test('unlocks only after upstream task is done and handoff is accepted', () => {
  assert.equal(evaluateTaskReadiness('edit', tasks, deps).state, 'ready');
  const completedEditTasks = tasks.map((task) => task.id === 'edit' ? { ...task, status: 'done' } : task);\n  assert.equal(evaluateTaskReadiness('qc', completedEditTasks, deps).state, 'awaiting_acceptance');
  const failedTasks = tasks.map((task) => task.id === 'asset' ? { ...task, status: 'failed' } : task);
  assert.equal(evaluateTaskReadiness('edit', failedTasks, deps).state, 'blocked_failed');
});

test('returns transitive downstream tasks once in dependency order', () => {
  assert.deepEqual(getDownstreamTaskIds('brief', deps), ['asset', 'edit', 'qc']);
});

test('requires versioned artifact with HTTPS URI and SHA-256 checksum', () => {
  assert.equal(validateArtifactEvidence({
    artifact_url: 'https://files.example.com/output.zip',
    version: 1,
    sha256: 'a'.repeat(64),
  }).ok, true);
  assert.equal(validateArtifactEvidence({
    artifact_url: 'http://files.example.com/output.zip',
    version: 1,
    sha256: 'bad',
  }).ok, false);
});
