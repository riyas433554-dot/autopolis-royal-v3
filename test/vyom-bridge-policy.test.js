import test from 'node:test';
import assert from 'node:assert/strict';
import { isBridgeAuthorized, validateBridgeTask } from '../api/vyom-bridge-policy.js';

test('bridge auth rejects missing configuration and wrong tokens', () => {
  const token = 's'.repeat(40);
  assert.equal(isBridgeAuthorized('Bearer ' + token, ''), false);
  assert.equal(isBridgeAuthorized('', token), false);
  assert.equal(isBridgeAuthorized('Bearer wrong', token), false);
  assert.equal(isBridgeAuthorized('Bearer ' + token, token), true);
});

test('bridge task input requires a bounded title', () => {
  assert.throws(() => validateBridgeTask({ title: '' }), /title/);
  assert.throws(() => validateBridgeTask({ title: 'x'.repeat(161) }), /160/);
});

test('bridge task input strips privileged fields and applies safe defaults', () => {
  const task = validateBridgeTask({
    title: 'Fix Autopolis build',
    description: 'Inspect failing build',
    priority: 'high',
    deliverable_type: 'code',
    company_id: 999,
    assigned_agent_id: 12,
    youtube_account_id: 'private-account',
    status: 'done',
    team_id: 'attacker-team',
  });
  assert.deepEqual(task, {
    title: 'Fix Autopolis build',
    description: 'Inspect failing build',
    priority: 'high',
    deliverable_type: 'code',
  });
});

test('bridge task input rejects unknown deliverable types and clamps text', () => {
  assert.throws(() => validateBridgeTask({ title: 'Task', deliverable_type: 'admin' }), /deliverable_type/);
  const task = validateBridgeTask({ title: 'Task', description: 'x'.repeat(13000) });
  assert.equal(task.description.length, 12000);
  assert.equal(task.priority, 'medium');
  assert.equal(task.deliverable_type, 'code');
});
