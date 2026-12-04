import test from 'node:test';
import assert from 'node:assert/strict';
import { createResourcesHandler } from '../api/resources-handler.js';

function responseRecorder() {
  return {
    statusCode: 200,
    body: undefined,
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    end() { return this; },
  };
}

function supabaseFake() {
  const calls = [];
  const client = {
    from(table) {
      calls.push({ method: 'from', table });
      const query = {
        select(columns) { calls.push({ method: 'select', table, columns }); return query; },
        order(column, options) { calls.push({ method: 'order', table, column, options }); return query; },
        limit(count) { calls.push({ method: 'limit', table, count }); return query; },
        eq(column, value) { calls.push({ method: 'eq', table, column, value }); return query; },
        delete() { calls.push({ method: 'delete', table }); return query; },
        insert(row) {
          calls.push({ method: 'insert', table, row });
          return { select() { return { async single() { return { data: { id: 44, ...row }, error: null }; } }; } };
        },
        then(resolve, reject) {
          const data = table === 'resources' ? [] : null;
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  return { client, calls };
}

test('guest cannot create a Resource Library item and no database call occurs', async () => {
  const fake = supabaseFake();
  const handler = createResourcesHandler({ supabaseClient: fake.client, env: { AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN: 'owner-token' } });
  const res = responseRecorder();

  await handler({ method: 'POST', headers: {}, body: { title: 'Injected resource' } }, res);

  assert.equal(res.statusCode, 401);
  assert.equal(fake.calls.some(call => call.method === 'from'), false);
});

test('guest cannot delete a Resource Library item and no database call occurs', async () => {
  const fake = supabaseFake();
  const handler = createResourcesHandler({ supabaseClient: fake.client, env: { AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN: 'owner-token' } });
  const res = responseRecorder();

  await handler({ method: 'DELETE', headers: {}, body: { id: 44 } }, res);

  assert.equal(res.statusCode, 401);
  assert.equal(fake.calls.some(call => call.method === 'from'), false);
});

test('public Resource Library GET remains available without owner credentials', async () => {
  const fake = supabaseFake();
  const handler = createResourcesHandler({ supabaseClient: fake.client, env: { AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN: 'owner-token' } });
  const res = responseRecorder();

  await handler({ method: 'GET', headers: {} }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, []);
  assert.equal(fake.calls.some(call => call.method === 'select'), true);
});

test('exact owner token permits Resource Library creation', async () => {
  const fake = supabaseFake();
  const handler = createResourcesHandler({ supabaseClient: fake.client, env: { AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN: 'owner-token' } });
  const res = responseRecorder();

  await handler({
    method: 'POST',
    headers: { authorization: 'Bearer owner-token' },
    body: { title: 'Owner reference', url: 'https://example.com', type: 'reference', tags: 'docs' },
  }, res);

  assert.equal(res.statusCode, 201);
  assert.deepEqual(fake.calls.find(call => call.method === 'insert' && call.table === 'resources')?.row, {
    title: 'Owner reference', url: 'https://example.com', type: 'reference', tags: 'docs', added_by: 'Owner',
  });
});
