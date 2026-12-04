import test from 'node:test';
import assert from 'node:assert/strict';
import { createBookmarksHandler } from '../api/bookmarks-handler.js';

function responseRecorder() {
  return {
    statusCode: 200,
    body: undefined,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    end() { return this; },
  };
}

function supabaseFake({ user, authError, existing = [], existingError = null, deleteError = null } = {}) {
  const calls = [];
  let operation = 'select';
  const client = {
    auth: {
      async getUser(token) {
        calls.push({ method: 'getUser', token });
        if (authError) return { data: { user: null }, error: authError };
        return { data: { user: user || null }, error: user ? null : { status: 401, name: 'AuthApiError' } };
      },
    },
    from(table) {
      calls.push({ method: 'from', table });
      const query = {
        select(columns) { calls.push({ method: 'select', columns }); return query; },
        eq(column, value) { calls.push({ method: 'eq', column, value }); return query; },
        delete() { operation = 'delete'; calls.push({ method: 'delete' }); return query; },
        insert(row) {
          calls.push({ method: 'insert', row });
          return { select() { return { async single() { return { data: { id: 55, ...row }, error: null }; } }; } };
        },
        then(resolve, reject) {
          const result = operation === 'delete'
            ? { data: null, error: deleteError }
            : { data: existing, error: existingError };
          return Promise.resolve(result).then(resolve, reject);
        },
      };
      return query;
    },
  };
  return { client, calls };
}

test('invalid supplied token is rejected before any bookmark database access', async () => {
  const fake = supabaseFake();
  const handler = createBookmarksHandler({ supabaseClient: fake.client });
  const res = responseRecorder();

  await handler({ method: 'POST', headers: { authorization: 'Bearer expired' }, body: { post_id: 7 } }, res);

  assert.equal(res.statusCode, 401);
  assert.equal(fake.calls.some(call => call.method === 'from'), false);
  assert.equal(fake.calls.some(call => call.method === 'insert' || call.method === 'delete'), false);
});

test('guest POST ignores caller-supplied email and keeps the shared guest scope', async () => {
  const fake = supabaseFake();
  const handler = createBookmarksHandler({ supabaseClient: fake.client });
  const res = responseRecorder();

  await handler({ method: 'POST', headers: {}, body: { post_id: 7, user_email: 'victim@example.com' } }, res);

  assert.equal(res.statusCode, 201);
  assert.deepEqual(fake.calls.find(call => call.method === 'insert')?.row, { post_id: 7, user_email: 'guest' });
});

test('authenticated POST ignores caller-supplied email and stores the verified user email', async () => {
  const fake = supabaseFake({
    user: { id: 'auth-user-1', email: 'owner@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' },
  });
  const handler = createBookmarksHandler({ supabaseClient: fake.client });
  const res = responseRecorder();

  await handler({
    method: 'POST',
    headers: { authorization: 'Bearer valid-token' },
    body: { post_id: 9, user_email: 'victim@example.com' },
  }, res);

  assert.equal(res.statusCode, 201);
  assert.deepEqual(fake.calls.find(call => call.method === 'insert')?.row, { post_id: 9, user_email: 'owner@example.com' });
});

test('bookmark lookup errors fail closed without attempting an insert', async () => {
  const fake = supabaseFake({ existingError: { message: 'bookmark lookup failed' } });
  const handler = createBookmarksHandler({ supabaseClient: fake.client });
  const res = responseRecorder();

  await handler({ method: 'POST', headers: {}, body: { post_id: 12 } }, res);

  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error, 'bookmark lookup failed');
  assert.equal(fake.calls.some(call => call.method === 'insert' || call.method === 'delete'), false);
});

test('bookmark delete errors are returned instead of reporting an unsaved result', async () => {
  const fake = supabaseFake({
    existing: [{ id: 91, post_id: 12, user_email: 'guest' }],
    deleteError: { message: 'bookmark delete failed' },
  });
  const handler = createBookmarksHandler({ supabaseClient: fake.client });
  const res = responseRecorder();

  await handler({ method: 'POST', headers: {}, body: { post_id: 12 } }, res);

  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error, 'bookmark delete failed');
  assert.equal(fake.calls.some(call => call.method === 'delete'), true);
  assert.equal(fake.calls.some(call => call.method === 'insert'), false);
});

test('authenticated GET filters only by the verified user email, not query input', async () => {
  const fake = supabaseFake({
    user: { id: 'auth-user-1', email: 'owner@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' },
  });
  const handler = createBookmarksHandler({ supabaseClient: fake.client });
  const res = responseRecorder();

  await handler({
    method: 'GET',
    headers: { authorization: 'Bearer valid-token' },
    query: { user_email: 'victim@example.com' },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(fake.calls.filter(call => call.method === 'eq'), [{ method: 'eq', column: 'user_email', value: 'owner@example.com' }]);
});

test('Auth outage returns 503 without falling back to guest or touching bookmarks', async () => {
  const fake = supabaseFake({ authError: { status: 503, name: 'AuthRetryableFetchError' } });
  const handler = createBookmarksHandler({ supabaseClient: fake.client });
  const res = responseRecorder();

  await handler({ method: 'GET', headers: { authorization: 'Bearer valid-token' }, query: {} }, res);

  assert.equal(res.statusCode, 503);
  assert.equal(fake.calls.some(call => call.method === 'from'), false);
});
