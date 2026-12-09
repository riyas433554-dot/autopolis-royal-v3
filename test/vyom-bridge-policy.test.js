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


test('Vyom lifecycle action validation accepts only a bounded source task ID for claim', () => {
  assert.deepEqual(validateVyomBridgeAction({ action: 'claim', task_id: 42, company_id: 16, team_id: 'attacker' }), {
    action: 'claim',
    task_id: 42,
  });
  assert.throws(() => validateVyomBridgeAction({ action: 'claim', task_id: 0 }), /task_id/);
  assert.throws(() => validateVyomBridgeAction({ action: 'claim', task_id: '42' }), /task_id/);
});

test('Vyom heartbeat and release require a valid lease token and bounded progress/reason', () => {
  const lease = '123e4567-e89b-42d3-a456-426614174000';
  assert.deepEqual(validateVyomBridgeAction({ action: 'heartbeat', task_id: 42, lease_token: lease, progress: 45 }), {
    action: 'heartbeat', task_id: 42, lease_token: lease, progress: 45,
  });
  assert.throws(() => validateVyomBridgeAction({ action: 'heartbeat', task_id: 42, lease_token: 'bad', progress: 45 }), /lease/);
  assert.throws(() => validateVyomBridgeAction({ action: 'heartbeat', task_id: 42, lease_token: lease, progress: 100 }), /progress/);
  assert.deepEqual(validateVyomBridgeAction({ action: 'release', task_id: 42, lease_token: lease, reason: 'Missing repository permission' }), {
    action: 'release', task_id: 42, lease_token: lease, reason: 'Missing repository permission',
  });
});

test('Vyom repository writes reject unsafe paths and oversized content', () => {
  const lease = '123e4567-e89b-42d3-a456-426614174000';
  assert.deepEqual(validateVyomBridgeAction({
    action: 'write_repository_file', task_id: 42, lease_token: lease,
    path: 'api/repair.js', content: 'export const fixed = true;', message: 'fix: repair task',
  }), {
    action: 'write_repository_file', task_id: 42, lease_token: lease,
    path: 'api/repair.js', content: 'export const fixed = true;', message: 'fix: repair task',
  });
  assert.throws(() => validateVyomBridgeAction({
    action: 'write_repository_file', task_id: 42, lease_token: lease,
    path: '../.env', content: 'secret', message: 'fix',
  }), /path/);
  assert.throws(() => validateVyomBridgeAction({
    action: 'write_repository_file', task_id: 42, lease_token: lease,
    path: 'api/repair.js', content: 'x'.repeat(100001), message: 'fix',
  }), /content/);
});

test('Vyom artifact writes require a safe relative path and non-empty bounded text', () => {
  const lease = '123e4567-e89b-42d3-a456-426614174000';
  assert.deepEqual(validateVyomBridgeAction({
    action: 'write_artifact_file', task_id: 42, lease_token: lease,
    path: 'deliverable/report.md', content: '# Verified report',
  }), {
    action: 'write_artifact_file', task_id: 42, lease_token: lease,
    path: 'deliverable/report.md', content: '# Verified report',
  });
  assert.throws(() => validateVyomBridgeAction({
    action: 'write_artifact_file', task_id: 42, lease_token: lease,
    path: '.env', content: 'bad',
  }), /path/);
  assert.throws(() => validateVyomBridgeAction({
    action: 'write_artifact_file', task_id: 42, lease_token: lease,
    path: 'report.md', content: '',
  }), /content/);
});

test('Vyom complete requires server-issued verification evidence ID', () => {
  const lease = '123e4567-e89b-42d3-a456-426614174000';
  const verification = '223e4567-e89b-42d3-a456-426614174000';
  assert.deepEqual(validateVyomBridgeAction({
    action: 'complete', task_id: 42, lease_token: lease, verification_id: verification,
  }), {
    action: 'complete', task_id: 42, lease_token: lease, verification_id: verification,
  });
  assert.throws(() => validateVyomBridgeAction({
    action: 'complete', task_id: 42, lease_token: lease, verification_id: 'fake',
  }), /verification/);
  assert.throws(() => validateVyomBridgeAction({ action: 'invent', task_id: 42 }), /action/);
});
