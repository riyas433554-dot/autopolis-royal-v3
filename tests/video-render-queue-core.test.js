import assert from 'node:assert/strict';
import test from 'node:test';
import { createVideoRenderQueueHandler } from '../api/video-render-queue-core.js';

function fixture({ token = 'queue-secret', claim = [], heartbeat = true, archive = true } = {}) {
  const calls = [];
  const supabaseClient = {
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === 'autopolis_claim_video_render') return { data: claim, error: null };
      if (name === 'autopolis_heartbeat_video_render') return { data: heartbeat, error: null };
      if (name === 'autopolis_archive_video_render') return { data: archive, error: null };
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

test('claim returns one durable PGMQ message and asks for a bounded visibility lease', async () => {
  const message = { msg_id: 17, read_ct: 1, message: { job_id: 'render-17' } };
  const f = fixture({ claim: [message] });
  const res = await call(f, { action: 'claim' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, message });
  assert.deepEqual(f.calls, [{
    name: 'autopolis_claim_video_render',
    args: { p_visibility_timeout_seconds: 900, p_batch_size: 1 },
  }]);
});

test('empty claim returns null without pretending a job was acquired', async () => {
  const f = fixture({ claim: [] });
  const res = await call(f, { action: 'claim' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, message: null });
});

test('heartbeat and archive validate message ids and call only the matching RPC', async () => {
  const f = fixture();
  const heartbeat = await call(f, { action: 'heartbeat', message_id: 17 });
  assert.equal(heartbeat.statusCode, 200);
  assert.deepEqual(heartbeat.body, { ok: true, extended: true });
  const archive = await call(f, { action: 'ack', message_id: 17 });
  assert.equal(archive.statusCode, 200);
  assert.deepEqual(archive.body, { ok: true, archived: true });
  assert.deepEqual(f.calls, [
    { name: 'autopolis_heartbeat_video_render', args: { p_message_id: 17, p_visibility_timeout_seconds: 900 } },
    { name: 'autopolis_archive_video_render', args: { p_message_id: 17 } },
  ]);
  const invalid = await call(f, { action: 'ack', message_id: 0 });
  assert.equal(invalid.statusCode, 400);
  assert.equal(f.calls.length, 2);
});

test('queue endpoint rejects unknown actions and non-POST methods', async () => {
  const f = fixture();
  assert.equal((await call(f, { action: 'purge' })).statusCode, 400);
  assert.equal((await call(f, {}, 'Bearer queue-secret', 'GET')).statusCode, 405);
  assert.equal(f.calls.length, 0);
});

test('queue RPC failures fail closed with a generic response', async () => {
  const f = fixture();
  f.handler = createVideoRenderQueueHandler({
    supabaseClient: { async rpc() { return { data: null, error: new Error('sensitive db detail') }; } },
    env: { VIDEO_RENDERER_TOKEN: 'queue-secret' }, logger: { error() {} },
  });
  const res = await call(f, { action: 'claim' });
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.body, { error: 'Durable render queue is temporarily unavailable' });
  assert.equal(JSON.stringify(res.body).includes('sensitive'), false);
});
