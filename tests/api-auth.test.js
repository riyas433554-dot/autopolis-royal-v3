import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApiRequestOptions, getSessionAccessToken } from '../src/lib/api-auth.js';

test('adds a Supabase bearer token to same-origin API requests', () => {
  const request = buildApiRequestOptions('/api/tasks?limit=10', { method: 'GET' }, 'supabase-access-token');

  assert.equal(request.headers.get('authorization'), 'Bearer supabase-access-token');
  assert.equal(request.headers.get('content-type'), 'application/json');
  assert.equal(request.method, 'GET');
});

test('guest requests remain unauthenticated when there is no session token', () => {
  const request = buildApiRequestOptions('/api/buildings', undefined, undefined);

  assert.equal(request.headers.has('authorization'), false);
  assert.equal(request.headers.get('content-type'), 'application/json');
});

test('preserves an explicit owner or renderer authorization header', () => {
  const request = buildApiRequestOptions(
    '/api/agent-run',
    { method: 'POST', headers: { Authorization: 'Bearer owner-lifecycle-token' } },
    'supabase-access-token',
  );

  assert.equal(request.headers.get('authorization'), 'Bearer owner-lifecycle-token');
});

test('does not attach a Supabase token to external or non-API URLs', () => {
  const external = buildApiRequestOptions('https://example.com/api/tasks', {}, 'supabase-access-token');
  const relative = buildApiRequestOptions('/assets/config.json', {}, 'supabase-access-token');

  assert.equal(external.headers.has('authorization'), false);
  assert.equal(relative.headers.has('authorization'), false);
});

test('supports Headers instances and preserves a caller content type', () => {
  const headers = new Headers({ 'Content-Type': 'application/problem+json', 'X-Request-Id': 'req-123' });
  const request = buildApiRequestOptions('/api/tasks', { headers }, 'supabase-access-token');

  assert.equal(request.headers.get('content-type'), 'application/problem+json');
  assert.equal(request.headers.get('x-request-id'), 'req-123');
  assert.equal(request.headers.get('authorization'), 'Bearer supabase-access-token');
});

test('reads a non-empty access token from a Supabase session', async () => {
  const token = await getSessionAccessToken({
    async getSession() {
      return { data: { session: { access_token: 'session-token' } }, error: null };
    },
  });

  assert.equal(token, 'session-token');
});

test('returns no token for guest sessions and auth lookup errors', async () => {
  const guest = await getSessionAccessToken({
    async getSession() {
      return { data: { session: null }, error: null };
    },
  });
  const failed = await getSessionAccessToken({
    async getSession() {
      throw new Error('auth storage unavailable');
    },
  });

  assert.equal(guest, undefined);
  assert.equal(failed, undefined);
});
