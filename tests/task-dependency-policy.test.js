import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateTaskGraph,
  evaluateTaskReadiness,
  getDownstreamTaskIds,
  validateArtifactEvidence,
  validateAcceptanceCriteria,
  validateQcChecks,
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
  const completedEditTasks = tasks.map((task) => task.id === 'edit' ? { ...task, status: 'done' } : task);
  assert.equal(evaluateTaskReadiness('qc', completedEditTasks, deps).state, 'awaiting_acceptance');
  const failedTasks = tasks.map((task) => task.id === 'asset' ? { ...task, status: 'failed' } : task);
  assert.equal(evaluateTaskReadiness('edit', failedTasks, deps).state, 'blocked_failed');
});

test('returns transitive downstream tasks once in dependency order', () => {
  assert.deepEqual(getDownstreamTaskIds('brief', deps), ['asset', 'edit', 'qc']);
  const branching = [
    { task_id: 'b', depends_on_task_id: 'a' },
    { task_id: 'd', depends_on_task_id: 'b' },
    { task_id: 'c', depends_on_task_id: 'a' },
    { task_id: 'e', depends_on_task_id: 'c' },
    { task_id: 'd', depends_on_task_id: 'e' },
  ];
  const order = getDownstreamTaskIds('a', branching);
  assert.ok(order.indexOf('b') < order.indexOf('d'));
  assert.ok(order.indexOf('e') < order.indexOf('d'));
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

test('dependency linking is serialized and cycle-checked in the database', async () => {
  const { readFile } = await import('node:fs/promises');
  const migration = await readFile(new URL('../supabase/migrations/20261202000400_task_dependency_handoffs.sql', import.meta.url), 'utf8');
  const handoffApi = await readFile(new URL('../api/company-handoff.js', import.meta.url), 'utf8');

  assert.match(migration, /create or replace function public\.link_task_dependency/i);
  assert.match(migration, /pg_advisory_xact_lock/i);
  assert.match(migration, /with recursive/i);
  assert.match(handoffApi, /\.rpc\(['"]link_task_dependency['"]/);
});


test('acceptance criteria must be non-empty text', () => {
  assert.equal(validateAcceptanceCriteria(['approved spec', 'QC passes']).ok, true);
  assert.equal(validateAcceptanceCriteria(['approved spec', '  ']).ok, false);
  assert.equal(validateAcceptanceCriteria([{}]).ok, false);
});

test('QC checks require named passing results', () => {
  assert.equal(validateQcChecks([{ name: 'integrity', passed: true }]).ok, true);
  assert.equal(validateQcChecks([{ name: 'integrity', passed: false }]).ok, false);
  assert.equal(validateQcChecks([{ name: 'integrity' }]).ok, false);
  assert.equal(validateQcChecks([{}]).ok, false);
});


test('claim, agent state, and run ledger are committed atomically', async () => {
  const { readFile } = await import('node:fs/promises');
  const migration = await readFile(new URL('../supabase/migrations/20261202000400_task_dependency_handoffs.sql', import.meta.url), 'utf8');
  const agentRunApi = await readFile(new URL('../api/agent-run.js', import.meta.url), 'utf8');

  assert.match(migration, /drop function if exists public\.claim_agent_task\(integer, integer, text, text, timestamptz\)/i);
  assert.match(migration, /create unique index if not exists agent_runs_run_key_unique/i);
  assert.match(migration, /insert into public\.agent_runs\s*\([\s\S]*?run_key[\s\S]*?\)\s*values/i);
  assert.match(migration, /recover_stale_agent_tasks[\s\S]*?set status = 'failed'/i);
  assert.match(agentRunApi, /p_run_key: leaseToken/);
  assert.match(agentRunApi, /runId = claim\.run_id/);
  assert.doesNotMatch(agentRunApi, /from\(['"]agent_runs['"]\)\.insert/);
});
