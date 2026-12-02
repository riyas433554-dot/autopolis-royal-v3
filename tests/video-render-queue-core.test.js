import assert from 'node:assert/strict';
import test from 'node:test';
import { createVideoRenderQueueHandler } from '../api/video-render-queue-core.js';

function fixture({ token = 'queue-secret', claim = [], heartbeat = true, acknowledged = true } = {}) {
  const calls = [];
  const supabaseClient = {
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === 'autopolis_claim_video_render') return { data: claim, error: null };
      if (name === 'autopolis_heartbeat_video_render') return { data: heartbeat, error: null };
      if (name === 'autopolis_ack_video_render') return { data: acknowledged, error: null };
      return { data: null, error: new Error('unknown rpc') };
    },
  };
  const handler = createVideoRenderQueueHandler({
    supabaseClient, env: { VIDEO_RENDERER_TOKEN: token }, logger: { error() {} },
  });
  return { handler, calls };
}
function response() {
  return { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }, setHeader() {}, end() {} };
}
async function call(f, body, authorization = 'Bearer queue-secret', method = 'POST') {
  const res = response();
  await f.handler({ method, headers: { authorization }, body }, res);
  return res;
}

test('queue endpoint rejects unauthorized callers before touching Supabase', async () => {
  const f = fixture();
  const res = await call(f, { action: 'claim' }, 'Bearer wrong');
  assert.equal(res.statusCode, 401);
  assert.deepEqual(f.calls, []);
});

test('claim returns one durable PGMQ message with bounded visibility lease', async () => {
  const message = { msg_id: 17, read_ct: 1, message: { job_id: 'render-17' } };
  const f = fixture({ claim: [message] });
  const res = await call(f, { action: 'claim' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, message });
  assert.deepEqual(f.calls, [{ name: 'autopolis_claim_video_render',
    args: { p_visibility_timeout_seconds: 900, p_batch_size: 1 } }]);
});

test('empty claim returns null', async () => {
  const f = fixture({ claim: [] });
  const res = await call(f, { action: 'claim' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, message: null });
});

test('heartbeat and ack validate ids and call their RPCs', async () => {
  const f = fixture();
  assert.deepEqual((await call(f, { action: 'heartbeat', message_id: 17 })).body, { ok: true, extended: true });
  assert.deepEqual((await call(f, { action: 'ack', message_id: 17 })).body, { ok: true, acknowledged: true });
  assert.equal((await call(f, { action: 'ack', message_id: 0 })).statusCode, 400);
  assert.equal(f.calls.length, 2);
});

test('unsupported actions and methods are rejected', async () => {
  const f = fixture();
  assert.equal((await call(f, { action: 'purge' })).statusCode, 400);
  assert.equal((await call(f, {}, 'Bearer queue-secret', 'GET')).statusCode, 405);
  assert.equal(f.calls.length, 0);
});
