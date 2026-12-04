import test from 'node:test';
import assert from 'node:assert/strict';
import { extractBearerToken, authenticateSupabaseUser, hasTrustedAppRole } from '../api/auth-guard.js';

test('extracts a single bearer token from the normalized request header', () => {
  assert.equal(extractBearerToken({ headers: { authorization: 'Bearer access-token-123' } }), 'access-token-123');
  assert.equal(extractBearerToken({ headers: { authorization: 'bearer access-token-123' } }), 'access-token-123');
});

test('rejects missing, malformed, and multi-part authorization headers', () => {
  assert.equal(extractBearerToken({ headers: {} }), null);
  assert.equal(extractBearerToken({ headers: { authorization: 'Basic abc' } }), null);
  assert.equal(extractBearerToken({ headers: { authorization: 'Bearer token extra' } }), null);
  assert.equal(extractBearerToken({ headers: { authorization: 'Bearer ' } }), null);
  assert.equal(extractBearerToken(null), null);
});

test('validates the token with Supabase Auth and returns the verified user', async () => {
  const expectedUser = { id: 'auth-user-1', app_metadata: { role: 'owner' }, user_metadata: {} };
  const result = await authenticateSupabaseUser(
    { headers: { authorization: 'Bearer valid-token' } },
    { auth: { async getUser(token) { assert.equal(token, 'valid-token'); return { data: { user: expectedUser }, error: null }; } } },
  );

  assert.deepEqual(result, { ok: true, user: expectedUser, status: 200, error: null });
});

test('rejects invalid, expired, or unverifiable tokens', async () => {
  const result = await authenticateSupabaseUser(
    { headers: { authorization: 'Bearer expired-token' } },
    { auth: { async getUser() { return { data: { user: null }, error: { name: 'AuthApiError', status: 401 } }; } } },
  );

  assert.deepEqual(result, { ok: false, user: null, status: 401, error: 'invalid_token' });
});

test('reports auth service failures as unavailable rather than invalid credentials', async () => {
  const result = await authenticateSupabaseUser(
    { headers: { authorization: 'Bearer valid-token' } },
    { auth: { async getUser() { throw new Error('network unavailable'); } } },
  );

  assert.deepEqual(result, { ok: false, user: null, status: 503, error: 'auth_unavailable' });
});

test('reports a missing auth client as unavailable', async () => {
  const result = await authenticateSupabaseUser(
    { headers: { authorization: 'Bearer valid-token' } },
    {},
  );

  assert.deepEqual(result, { ok: false, user: null, status: 503, error: 'auth_unavailable' });
});

test('only trusts server-controlled app_metadata role, never user_metadata role', () => {
  assert.equal(hasTrustedAppRole({ app_metadata: { role: 'owner' } }, 'owner'), true);
  assert.equal(hasTrustedAppRole({ user_metadata: { role: 'owner' } }, 'owner'), false);
  assert.equal(hasTrustedAppRole({ app_metadata: { role: 'member' }, user_metadata: { role: 'owner' } }, 'owner'), false);
  assert.equal(hasTrustedAppRole({ app_metadata: { roles: ['owner'] } }, 'owner'), false);
  assert.equal(hasTrustedAppRole(null, 'owner'), false);
});
