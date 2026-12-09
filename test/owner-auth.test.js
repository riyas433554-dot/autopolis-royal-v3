import test from 'node:test';
import assert from 'node:assert/strict';
import { createOwnerAuthorizer } from '../api/owner-auth.js';

function makeRequest(authorization) {
  return { headers: authorization ? { authorization } : {} };
}

function makeClient(user, error = null) {
  return {
    auth: {
      async getUser(token) {
        if (token !== 'valid-jwt') return { data: { user: null }, error: new Error('invalid token') };
        return { data: { user }, error };
      },
    },
  };
}

test('owner authorization rejects missing bearer credentials', async () => {
  const authorize = createOwnerAuthorizer({
    supabaseClient: makeClient({ id: 'owner-1', email: 'owner@example.com' }),
    env: { AUTOPOLIS_OWNER_USER_IDS: 'owner-1' },
  });
  assert.deepEqual(await authorize(makeRequest()), {
    ok: false, status: 401, error: 'Owner sign-in required',
  });
});

test('owner authorization rejects invalid Supabase sessions', async () => {
  const authorize = createOwnerAuthorizer({
    supabaseClient: makeClient(null, new Error('invalid token')),
    env: { AUTOPOLIS_OWNER_USER_IDS: 'owner-1' },
  });
  const result = await authorize(makeRequest('Bearer valid-jwt'));
  assert.equal(result.ok, false);
  assert.equal(result.status, 401);
});

test('owner authorization rejects an authenticated non-owner', async () => {
  const authorize = createOwnerAuthorizer({
    supabaseClient: makeClient({ id: 'member-2', email: 'member@example.com' }),
    env: { AUTOPOLIS_OWNER_USER_IDS: 'owner-1' },
  });
  const result = await authorize(makeRequest('Bearer valid-jwt'));
  assert.equal(result.ok, false);
  assert.equal(result.status, 403);
});

test('owner authorization accepts an allowlisted Supabase user id', async () => {
  const authorize = createOwnerAuthorizer({
    supabaseClient: makeClient({ id: 'owner-1', email: 'owner@example.com' }),
    env: { AUTOPOLIS_OWNER_USER_IDS: 'owner-1,owner-2' },
  });
  const result = await authorize(makeRequest('Bearer valid-jwt'));
  assert.equal(result.ok, true);
  assert.equal(result.authType, 'supabase');
  assert.equal(result.user.id, 'owner-1');
});

test('owner authorization accepts a verified allowlisted email case-insensitively', async () => {
  const authorize = createOwnerAuthorizer({
    supabaseClient: makeClient({
      id: 'owner-3',
      email: 'Owner@Example.com',
      email_confirmed_at: '2026-01-01T00:00:00Z',
    }),
    env: { AUTOPOLIS_OWNER_EMAILS: 'owner@example.com' },
  });
  const result = await authorize(makeRequest('Bearer valid-jwt'));
  assert.equal(result.ok, true);
  assert.equal(result.user.id, 'owner-3');
});

test('owner authorization does not trust an unverified allowlisted email', async () => {
  const authorize = createOwnerAuthorizer({
    supabaseClient: makeClient({ id: 'owner-3', email: 'owner@example.com' }),
    env: { AUTOPOLIS_OWNER_EMAILS: 'owner@example.com' },
  });
  const result = await authorize(makeRequest('Bearer valid-jwt'));
  assert.equal(result.ok, false);
  assert.equal(result.status, 403);
});

test('owner authorization fails closed when the owner allowlist is missing', async () => {
  const authorize = createOwnerAuthorizer({
    supabaseClient: makeClient({ id: 'owner-1', email: 'owner@example.com' }),
    env: {},
  });
  const result = await authorize(makeRequest('Bearer valid-jwt'));
  assert.equal(result.ok, false);
  assert.equal(result.status, 503);
});

test('internal lifecycle token remains accepted only when explicitly allowed', async () => {
  const authorize = createOwnerAuthorizer({
    supabaseClient: makeClient(null),
    env: { AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN: 'internal-secret' },
  });
  const request = makeRequest('Bearer internal-secret');
  assert.equal((await authorize(request)).ok, true);
  assert.equal((await authorize(request, { allowInternalToken: false })).status, 401);
});

test('owner authorization fails closed when Supabase verification throws', async () => {
  const authorize = createOwnerAuthorizer({
    supabaseClient: { auth: { async getUser() { throw new Error('network down'); } } },
    env: { AUTOPOLIS_OWNER_USER_IDS: 'owner-1' },
  });
  const result = await authorize(makeRequest('Bearer valid-jwt'));
  assert.equal(result.ok, false);
  assert.equal(result.status, 503);
});
