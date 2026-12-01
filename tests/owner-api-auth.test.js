import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeOwnerRequest, isRequestAuthExempt } from '../api/owner-auth.js';

const owner = { id: 'owner-uuid', email: 'owner@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' };
const clientFor = (user, error = null) => ({
  auth: { getUser: async token => token === 'valid-token'
    ? { data: { user }, error }
    : { data: { user: null }, error: new Error('invalid token') } }
});

test('owner API rejects missing and invalid bearer sessions', async () => {
  assert.equal((await authorizeOwnerRequest({ headers: {} }, clientFor(owner), { AUTOPOLIS_OWNER_USER_ID: owner.id })).status, 401);
  assert.equal((await authorizeOwnerRequest({ headers: { authorization: 'Bearer bad' } }, clientFor(owner), { AUTOPOLIS_OWNER_USER_ID: owner.id })).status, 401);
});

test('owner API fails closed until an owner identity is configured', async () => {
  const result = await authorizeOwnerRequest({ headers: { authorization: 'Bearer valid-token' } }, clientFor(owner), {});
  assert.equal(result.status, 503);
});

test('owner API accepts only the configured immutable owner user id', async () => {
  const allowed = await authorizeOwnerRequest({ headers: { authorization: 'Bearer valid-token' } }, clientFor(owner), { AUTOPOLIS_OWNER_USER_ID: owner.id });
  const denied = await authorizeOwnerRequest({ headers: { authorization: 'Bearer valid-token' } }, clientFor(owner), { AUTOPOLIS_OWNER_USER_ID: 'someone-else' });
  assert.equal(allowed.ok, true);
  assert.equal(denied.status, 403);
});

test('owner email allowlist requires a verified matching email', async () => {
  const allowed = await authorizeOwnerRequest({ headers: { authorization: 'Bearer valid-token' } }, clientFor(owner), { AUTOPOLIS_OWNER_EMAIL: 'OWNER@example.com' });
  const unverified = await authorizeOwnerRequest({ headers: { authorization: 'Bearer valid-token' } }, clientFor({ ...owner, email_confirmed_at: null }), { AUTOPOLIS_OWNER_EMAIL: 'owner@example.com' });
  assert.equal(allowed.ok, true);
  assert.equal(unverified.status, 403);
});

test('only endpoints with their own token or public artifact guards bypass owner JWT middleware', () => {
  assert.equal(isRequestAuthExempt('/api/agent-run', 'agent-run'), true);
  assert.equal(isRequestAuthExempt('/api/video-render-callback', 'video-render-callback'), true);
  assert.equal(isRequestAuthExempt('/api/oauth/youtube/callback', 'oauth'), true);
  assert.equal(isRequestAuthExempt('/api/tasks', 'tasks'), false);
  assert.equal(isRequestAuthExempt('/api/connected', 'connected'), false);
  assert.equal(isRequestAuthExempt('/api/outputs', 'outputs'), false);
});
