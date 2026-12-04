import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiClient } from '../src/lib/api-client.js';

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('authenticated browser request forwards the verified session token', async () => {
  const calls = [];
  const api = createApiClient({
    auth: { async getSession() { return { data: { session: { access_token: 'user-session-token' } }, error: null }; } },
    fetchImpl: async (path, options) => { calls.push({ path, options }); return jsonResponse({ ok: true }); },
  });

  assert.deepEqual(await api('/api/tasks'), { ok: true });
  assert.equal(calls[0].options.headers.get('authorization'), 'Bearer user-session-token');
});

test('guest browser request remains tokenless', async () => {
  let captured;
  const api = createApiClient({
    auth: { async getSession() { return { data: { session: null }, error: null }; } },
    fetchImpl: async (_path, options) => { captured = options; return jsonResponse({ ok: true }); },
  });

  await api('/api/buildings');
  assert.equal(captured.headers.has('authorization'), false);
});

test('explicit owner lifecycle token is preserved and session lookup is skipped', async () => {
  let sessionLookups = 0;
  let captured;
  const api = createApiClient({
    auth: { async getSession() { sessionLookups++; return { data: { session: { access_token: 'user-token' } }, error: null }; } },
    fetchImpl: async (_path, options) => { captured = options; return jsonResponse({ ok: true }); },
  });

  await api('/api/agent-run', { headers: { Authorization: 'Bearer owner-lifecycle-token' } });
  assert.equal(captured.headers.get('authorization'), 'Bearer owner-lifecycle-token');
  assert.equal(sessionLookups, 0);
});

test('explicit renderer token is preserved without being replaced by user session', async () => {
  let captured;
  const api = createApiClient({
    auth: { async getSession() { return { data: { session: { access_token: 'user-token' } }, error: null }; } },
    fetchImpl: async (_path, options) => { captured = options; return jsonResponse({ ok: true }); },
  });

  await api('/api/video-render-queue', { headers: { Authorization: 'Bearer renderer-service-token' } });
  assert.equal(captured.headers.get('authorization'), 'Bearer renderer-service-token');
});

test('does not request or attach a session token for external URLs or static assets', async () => {
  let sessionLookups = 0;
  const captured = [];
  const api = createApiClient({
    auth: { async getSession() { sessionLookups++; return { data: { session: { access_token: 'user-token' } }, error: null }; } },
    fetchImpl: async (path, options) => { captured.push({ path, options }); return jsonResponse({ ok: true }); },
  });

  await api('https://example.com/api/tasks');
  await api('/assets/config.json');
  assert.equal(sessionLookups, 0);
  assert.equal(captured.every(item => !item.options.headers.has('authorization')), true);
});

test('continues as a guest if local session lookup fails', async () => {
  let captured;
  const api = createApiClient({
    auth: { async getSession() { throw new Error('auth storage unavailable'); } },
    fetchImpl: async (_path, options) => { captured = options; return jsonResponse({ ok: true }); },
  });

  await api('/api/posts');
  assert.equal(captured.headers.has('authorization'), false);
});

test('preserves JSON response errors and caller-provided headers', async () => {
  let captured;
  const api = createApiClient({
    auth: { async getSession() { return { data: { session: { access_token: 'user-token' } }, error: null }; } },
    fetchImpl: async (_path, options) => { captured = options; return jsonResponse({ error: 'forbidden' }, 403); },
  });

  await assert.rejects(api('/api/private', { headers: { 'X-Request-Id': 'req-42' } }), /forbidden/);
  assert.equal(captured.headers.get('x-request-id'), 'req-42');
});
