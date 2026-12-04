import test from 'node:test';
import assert from 'node:assert/strict';
import { callChatCompletion } from '../api/llm-runtime.js';

const config = {
  provider: 'custom',
  apiKey: 'test-key',
  model: 'test-model',
  endpoint: 'https://llm.example.test/v1/chat/completions',
};

function response(status, payload = {}, headers = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: name => headers[name.toLowerCase()] ?? null },
    json: async () => payload,
  };
}

test('retries HTTP 429 using Retry-After and succeeds', async () => {
  const delays = [];
  let calls = 0;
  const result = await callChatCompletion(config, [], 1024, {
    fetchImpl: async () => {
      calls += 1;
      return calls === 1
        ? response(429, { error: { message: 'rate limited' } }, { 'retry-after': '2' })
        : response(200, { choices: [{ message: { content: 'ok' } }] });
    },
    sleepImpl: async ms => delays.push(ms),
  });

  assert.equal(result.choices[0].message.content, 'ok');
  assert.equal(calls, 2);
  assert.deepEqual(delays, [2000]);
});

test('uses bounded exponential backoff when Retry-After is absent', async () => {
  const delays = [];
  let calls = 0;
  await callChatCompletion(config, [], 1024, {
    rateLimitRetries: 2,
    retryDelayMs: 250,
    fetchImpl: async () => {
      calls += 1;
      return calls < 3 ? response(429) : response(200, { choices: [{ message: { content: 'ok' } }] });
    },
    sleepImpl: async ms => delays.push(ms),
  });

  assert.equal(calls, 3);
  assert.deepEqual(delays, [250, 500]);
});

test('stops after the configured retry count and returns a clear 429 error', async () => {
  let calls = 0;
  await assert.rejects(
    callChatCompletion(config, [], 1024, {
      rateLimitRetries: 1,
      fetchImpl: async () => {
        calls += 1;
        return response(429, { error: { message: 'quota exceeded' } });
      },
      sleepImpl: async () => {},
    }),
    /rate limit persisted after retries: quota exceeded/,
  );
  assert.equal(calls, 2);
});

test('does not retry non-rate-limit HTTP errors', async () => {
  let calls = 0;
  await assert.rejects(
    callChatCompletion(config, [], 1024, {
      fetchImpl: async () => {
        calls += 1;
        return response(503, { error: { message: 'provider unavailable' } });
      },
      sleepImpl: async () => {},
    }),
    /provider unavailable/,
  );
  assert.equal(calls, 1);
});

test('limits simultaneous provider requests without blocking separate task runs', async () => {
  let active = 0;
  let maximumActive = 0;
  const limitedConfig = { ...config, maxConcurrency: 1 };
  const fetchImpl = async () => {
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    await new Promise(resolve => setTimeout(resolve, 10));
    active -= 1;
    return response(200, { choices: [{ message: { content: 'ok' } }] });
  };

  await Promise.all([
    callChatCompletion(limitedConfig, [], 1024, { fetchImpl }),
    callChatCompletion(limitedConfig, [], 1024, { fetchImpl }),
    callChatCompletion(limitedConfig, [], 1024, { fetchImpl }),
  ]);

  assert.equal(maximumActive, 1);
});
