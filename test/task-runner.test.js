import test from 'node:test';
import assert from 'node:assert/strict';
import { createTaskRunner } from '../task-runner.js';

test('tick invokes the protected run_next agent endpoint', async () => {
  let request;
  const runner = createTaskRunner({
    baseUrl: 'http://127.0.0.1:3201',
    token: 'owner-secret',
    fetchImpl: async (url, options) => {
      request = { url: String(url), options };
      return { ok: true, status: 200, json: async () => ({ ok: true, no_work: true }) };
    },
    logger: { info() {}, warn() {}, error() {} },
  });

  const result = await runner.tick();

  assert.equal(result.no_work, true);
  assert.equal(request.url, 'http://127.0.0.1:3201/api/agent-run');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers.authorization, 'Bearer owner-secret');
  assert.deepEqual(JSON.parse(request.options.body), { action: 'run_next' });
});

test('tick prevents concurrent task-runner requests', async () => {
  let resolveFetch;
  let calls = 0;
  const runner = createTaskRunner({
    baseUrl: 'http://localhost:3201',
    token: 'token',
    concurrency: 1,
    fetchImpl: () => {
      calls += 1;
      return new Promise(resolve => { resolveFetch = resolve; });
    },
    logger: { info() {}, warn() {}, error() {} },
  });

  const first = runner.tick();
  const second = await runner.tick();
  assert.equal(second.status, 'busy');
  assert.equal(calls, 1);

  resolveFetch({ ok: true, status: 200, json: async () => ({ ok: true, no_work: true }) });
  await first;
});

test('tick reports a non-success response without throwing', async () => {
  const runner = createTaskRunner({
    baseUrl: 'https://example.test',
    token: 'token',
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({ error: 'not ready' }) }),
    logger: { info() {}, warn() {}, error() {} },
  });

  const result = await runner.tick();
  assert.equal(result.error, 'Agent runner returned HTTP 503: not ready');
});

test('runner allows configured parallel claims but respects its concurrency cap', async () => {
  const resolvers = [];
  let calls = 0;
  const runner = createTaskRunner({
    baseUrl: 'http://localhost:3201',
    token: 'token',
    concurrency: 2,
    fetchImpl: () => {
      calls += 1;
      return new Promise(resolve => { resolvers.push(resolve); });
    },
    logger: { info() {}, warn() {}, error() {} },
  });

  const first = runner.tick();
  const second = runner.tick();
  const third = await runner.tick();
  assert.equal(calls, 2);
  assert.equal(third.status, 'busy');

  for (const resolve of resolvers) {
    resolve({ ok: true, status: 200, json: async () => ({ ok: true, no_work: true }) });
  }
  await Promise.all([first, second]);
});


test('tick resubmits stale submitted video renders through the owner retry endpoint', async () => {
  const requests = [];
  const supabaseClient = {
    from(table) {
      assert.equal(table, 'video_render_jobs');
      const query = {
        select() { return this; },
        eq(column, value) { assert.equal(column, 'status'); assert.equal(value, 'submitted'); return this; },
        limit(count) {
          assert.equal(count, 10);
          return Promise.resolve({ data: [{ task_id: 39, submitted_at: '2026-12-01T06:30:00.000Z' }], error: null });
        },
      };
      return query;
    },
  };
  const runner = createTaskRunner({
    baseUrl: 'http://127.0.0.1:3201',
    token: 'owner-secret',
    supabaseClient,
    rendererBaseUrl: 'https://render-worker.example.onrender.com',
    now: () => Date.parse('2026-12-01T06:40:00Z'),
    staleRenderAgeMs: 5 * 60 * 1000,
    staleRenderRetryIntervalMs: 60 * 1000,
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), options });
      if (String(url).endsWith('/api/video-render-retry')) {
        return { ok: true, status: 202, json: async () => ({ ok: true, status: 'submitted' }) };
      }
      if (String(url).endsWith('/health')) {
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, no_work: true }) };
    },
    logger: { info() {}, warn() {}, error() {} },
  });

  await runner.tick();

  const health = requests.find(request => request.url.endsWith('/health'));
  assert.ok(health, 'active render worker should be kept awake');
  assert.equal(health.options.method, 'GET');
  const retry = requests.find(request => request.url.endsWith('/api/video-render-retry'));
  assert.ok(retry, 'stale render should be retried');
  assert.equal(retry.options.method, 'POST');
  assert.equal(retry.options.headers.authorization, 'Bearer owner-secret');
  assert.deepEqual(JSON.parse(retry.options.body), { task_id: 39 });
});
