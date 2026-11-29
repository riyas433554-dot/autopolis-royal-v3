import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModelLeaderboard } from '../api/model-leaderboard-core.js';

test('leaderboard groups real run records by agent and exact provider/model', () => {
  const rows = [
    { agent_id: 7, provider: 'qwen', model: 'Qwen3-Coder', status: 'succeeded', started_at: '2026-01-01T00:00:00Z', completed_at: '2026-01-01T00:00:10Z', agent: { name: 'Coder A', role: 'Engineer' } },
    { agent_id: 7, provider: 'qwen', model: 'Qwen3-Coder', status: 'failed', started_at: '2026-01-01T00:00:00Z', completed_at: '2026-01-01T00:00:20Z', agent: { name: 'Coder A', role: 'Engineer' } },
    { agent_id: 8, provider: 'gemma', model: 'Gemma', status: 'succeeded', started_at: '2026-01-01T00:00:00Z', completed_at: '2026-01-01T00:00:08Z', agent: { name: 'Planner B', role: 'Planner' } },
  ];
  const result = buildModelLeaderboard(rows);
  assert.equal(result.length, 2);
  const coder = result.find(item => item.agent_id === 7);
  assert.equal(coder.agent_name, 'Coder A');
  assert.equal(coder.role, 'Engineer');
  assert.equal(coder.provider, 'qwen');
  assert.equal(coder.model, 'Qwen3-Coder');
  assert.equal(coder.attempts, 2);
  assert.equal(coder.success_rate, 50);
  assert.equal(coder.average_duration_seconds, 15);
});

test('leaderboard excludes incomplete durations and does not invent verifier pass rate', () => {
  const result = buildModelLeaderboard([
    { agent_id: 3, provider: 'nvidia', model: 'Nemotron', status: 'running', started_at: '2026-01-01T00:00:00Z', completed_at: null, agent: { name: 'Agent', role: 'Role' } },
  ]);
  assert.equal(result[0].attempts, 1);
  assert.equal(result[0].average_duration_seconds, null);
  assert.equal(result[0].success_rate, null);
  assert.equal(result[0].completed_runs, 0);
  assert.equal(result[0].verifier_pass_rate, null);
});
