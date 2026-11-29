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

test('runner supports up to eight configured workers while rejecting excess ticks', async () => {
  const resolvers = [];
  let calls = 0;
  const runner = createTaskRunner({
    baseUrl: 'http://localhost:3201',
    token: 'token',
    concurrency: 100,
    fetchImpl: () => {
      calls += 1;
      return new Promise(resolve => resolvers.push(resolve));
    },
    logger: { info() {}, warn() {}, error() {} },
  });

  const active = Array.from({ length: 8 }, () => runner.tick());
  const excess = await runner.tick();
  assert.equal(calls, 8);
  assert.equal(excess.status, 'busy');

  for (const resolve of resolvers) {
    resolve({ ok: true, status: 200, json: async () => ({ ok: true, no_work: true }) });
  }
  await Promise.all(active);
});

test('runner retries a parallel claim conflict immediately for another task', async () => {
  let calls = 0;
  const runner = createTaskRunner({
    baseUrl: 'http://localhost:3201',
    token: 'token',
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return { ok: false, status: 409, json: async () => ({ error: 'Task or agent was claimed by another runner' }) };
      return { ok: true, status: 200, json: async () => ({ ok: true, task_id: 42 }) };
    },
    logger: { info() {}, warn() {}, error() {} },
  });

  const result = await runner.tick();
  assert.equal(calls, 2);
  assert.equal(result.task_id, 42);
});
