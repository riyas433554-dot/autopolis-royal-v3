import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProviderRegistry, routeModelForTask } from '../api/provider-router.js';
import { callChatCompletion, getLlmConfig, resetProviderCooldowns } from '../api/llm-runtime.js';

const env = {
  NVIDIA_API_KEY: 'nv-test',
  AUTOPOLIS_LLM_MODEL: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  AUTOPOLIS_LLM_ALLOWED_HOSTS: 'models.example,compatible.example,qwen.example,hosted.example,china-models.example,custom-provider.example,nvidia-proxy.example,compat.example',
  AUTOPOLIS_OPENAI_COMPAT_API_KEY: 'compat-test',
  AUTOPOLIS_OPENAI_COMPAT_BASE_URL: 'https://models.example/v1/chat/completions',
  AUTOPOLIS_OPENAI_COMPAT_MODELS: JSON.stringify([
    { provider: 'qwen', model: 'Qwen/Qwen3-Coder', tasks: ['coding'], modelType: 'open-weight', access: 'configured' },
    { provider: 'gemma', model: 'google/gemma-3-27b-it', tasks: ['planning'], modelType: 'open-weight', access: 'configured' },
  ]),
};

test('registry includes configured NVIDIA and compatible Gemma/Qwen models with declared access', () => {
  const registry = buildProviderRegistry(env);
  assert.equal(registry.length, 3);
  assert.equal(registry.find(item => item.provider === 'qwen').modelType, 'open-weight');
  assert.equal(registry.find(item => item.provider === 'gemma').model, 'google/gemma-3-27b-it');
});

test('task routing selects a model that supports the task category', () => {
  const registry = buildProviderRegistry(env);
  assert.equal(routeModelForTask({ taskType: 'coding' }, registry).provider, 'qwen');
  assert.equal(routeModelForTask({ taskType: 'planning' }, registry).provider, 'gemma');
});

test('agent assignment overrides task routing only when the model is configured', () => {
  const registry = buildProviderRegistry(env);
  const assigned = routeModelForTask({ taskType: 'coding', agentId: 42 }, registry, { '42': 'google/gemma-3-27b-it' });
  assert.equal(assigned.model, 'google/gemma-3-27b-it');
  assert.equal(assigned.provider, 'gemma');
  assert.throws(() => routeModelForTask({ taskType: 'coding', agentId: 42 }, registry, { '42': 'unknown-model' }), /not configured/);
});

test('unknown task category falls back to configured default model', () => {
  const registry = buildProviderRegistry(env);
  assert.equal(routeModelForTask({ taskType: 'unknown' }, registry).model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
});

test('no configured provider fails closed rather than inventing a free model', () => {
  assert.throws(() => buildProviderRegistry({}), /No LLM provider configured/);
});

test('compatible-only registry can bootstrap config before task-specific routing', () => {
  const compatibleOnly = {
    AUTOPOLIS_OPENAI_COMPAT_API_KEY: 'key',
    AUTOPOLIS_OPENAI_COMPAT_BASE_URL: 'https://compatible.example/v1/chat/completions',
    AUTOPOLIS_LLM_ALLOWED_HOSTS: 'compatible.example',
    AUTOPOLIS_OPENAI_COMPAT_MODELS: JSON.stringify([
      { provider: 'qwen', model: 'Qwen-Coder', tasks: ['coding'], modelType: 'open-weight', access: 'configured' },
    ]),
  };
  const registry = buildProviderRegistry(compatibleOnly);
  assert.equal(routeModelForTask({ taskType: 'general' }, registry).model, 'Qwen-Coder');
});

test('an incomplete custom provider does not shadow a usable NVIDIA model', () => {
  const registry = buildProviderRegistry({
    AUTOPOLIS_LLM_API_KEY: 'custom-key',
    NVIDIA_API_KEY: 'nvidia-key',
  });
  const selected = routeModelForTask({ taskType: 'general' }, registry);
  assert.equal(selected.provider, 'nvidia');
  assert.ok(selected.model);
});

test('models can use provider-specific credentials and endpoints', () => {
  const registry = buildProviderRegistry({
    AUTOPOLIS_OPENAI_COMPAT_MODELS: JSON.stringify([
      { provider: 'qwen', model: 'Qwen-Coder', tasks: ['coding'], modelType: 'open-weight', access: 'configured' },
    ]),
    AUTOPOLIS_PROVIDER_QWEN_API_KEY: 'qwen-secret',
    AUTOPOLIS_PROVIDER_QWEN_BASE_URL: 'https://qwen.example/v1/chat/completions',
    AUTOPOLIS_LLM_ALLOWED_HOSTS: 'qwen.example',
  });
  assert.equal(registry[0].apiKey, 'qwen-secret');
  assert.equal(registry[0].endpoint, 'https://qwen.example/v1/chat/completions');
});

test('free-quota and limited hosted models are excluded from the active open-weight registry', () => {
  const registry = buildProviderRegistry({
    NVIDIA_API_KEY: 'nv-key',
    AUTOPOLIS_OPENAI_COMPAT_API_KEY: 'shared-key',
    AUTOPOLIS_OPENAI_COMPAT_BASE_URL: 'https://hosted.example/v1/chat/completions',
    AUTOPOLIS_LLM_ALLOWED_HOSTS: 'hosted.example',
    AUTOPOLIS_OPENAI_COMPAT_MODELS: JSON.stringify([
      { provider: 'qwen', model: 'Qwen-Open', tasks: ['coding'], modelType: 'open-weight', access: 'configured' },
      { provider: 'hosted-free', model: 'Strong-Free-Limit-Model', tasks: ['planning'], modelType: 'open-weight', access: 'free-tier' },
      { provider: 'hosted-limit', model: 'Quota-Limited-Model', tasks: ['video'], modelType: 'open-weight', access: 'quota-limited' },
      { provider: 'closed', model: 'Closed-Model', tasks: ['general'], modelType: 'proprietary', access: 'configured' },
    ]),
  });
  assert.deepEqual(registry.map(item => item.model), ['nvidia/nemotron-3.5-super-vl-120b-a12b', 'Qwen-Open']);
});

test('open-weight Chinese model families can be configured without free-tier tags', () => {
  const registry = buildProviderRegistry({
    AUTOPOLIS_OPENAI_COMPAT_API_KEY: 'provider-key',
    AUTOPOLIS_OPENAI_COMPAT_BASE_URL: 'https://china-models.example/v1/chat/completions',
    AUTOPOLIS_LLM_ALLOWED_HOSTS: 'china-models.example',
    AUTOPOLIS_OPENAI_COMPAT_MODELS: JSON.stringify([
      { provider: 'qwen', model: 'Qwen-Coder', tasks: ['coding'], modelType: 'open-weight', access: 'configured' },
      { provider: 'glm', model: 'GLM-Open', tasks: ['planning'], modelType: 'open-weight', access: 'configured' },
      { provider: 'internlm', model: 'InternLM-Open', tasks: ['general'], modelType: 'open-weight', access: 'configured' },
      { provider: 'yi', model: 'Yi-Open', tasks: ['general'], modelType: 'open-weight', access: 'configured' },
    ]),
  });
  assert.deepEqual(registry.map(item => item.provider), ['qwen', 'glm', 'internlm', 'yi']);
});

test('quota-limited custom model cannot enter active pool or shadow NVIDIA', () => {
  const registry = buildProviderRegistry({
    AUTOPOLIS_LLM_API_KEY: 'custom-key',
    AUTOPOLIS_LLM_MODEL: 'free-limit-model',
    AUTOPOLIS_LLM_ACCESS: 'free-tier',
    NVIDIA_API_KEY: 'nvidia-key',
  });
  assert.equal(registry.some(item => item.model === 'free-limit-model'), false);
  assert.equal(routeModelForTask({ taskType: 'general' }, registry).provider, 'nvidia');
});

test('NVIDIA hosted inference marked free-tier is excluded until a non-limited endpoint is configured', () => {
  const registry = buildProviderRegistry({
    NVIDIA_API_KEY: 'nv-key',
    AUTOPOLIS_NVIDIA_ACCESS: 'free-tier',
    AUTOPOLIS_OPENAI_COMPAT_API_KEY: 'qwen-key',
    AUTOPOLIS_OPENAI_COMPAT_BASE_URL: 'https://qwen.example/v1/chat/completions',
    AUTOPOLIS_LLM_ALLOWED_HOSTS: 'qwen.example',
    AUTOPOLIS_OPENAI_COMPAT_MODELS: JSON.stringify([
      { provider: 'qwen', model: 'Qwen-Open', tasks: ['coding'], modelType: 'open-weight', access: 'self-hosted' },
    ]),
  });
  assert.equal(registry.some(item => item.provider === 'nvidia'), false);
  assert.equal(registry[0].provider, 'qwen');
});

test('custom OpenAI-compatible endpoint cannot silently redirect NVIDIA requests', () => {
  const registry = buildProviderRegistry({
    NVIDIA_API_KEY: 'nv-key',
    AUTOPOLIS_LLM_API_KEY: 'custom-key',
    AUTOPOLIS_LLM_MODEL: 'custom-model',
    AUTOPOLIS_LLM_BASE_URL: 'https://custom-provider.example/v1/chat/completions',
    AUTOPOLIS_LLM_ALLOWED_HOSTS: 'custom-provider.example',
  });
  const nvidia = registry.find(item => item.provider === 'nvidia');
  const custom = registry.find(item => item.provider === 'custom');
  assert.equal(nvidia.endpoint, 'https://integrate.api.nvidia.com/v1/chat/completions');
  assert.equal(custom.endpoint, 'https://custom-provider.example/v1/chat/completions');
});

test('NVIDIA endpoint can be overridden only with its provider-specific setting', () => {
  const registry = buildProviderRegistry({
    NVIDIA_API_KEY: 'nv-key',
    AUTOPOLIS_NVIDIA_BASE_URL: 'https://nvidia-proxy.example/v1/chat/completions',
    AUTOPOLIS_LLM_ALLOWED_HOSTS: 'nvidia-proxy.example',
    AUTOPOLIS_LLM_BASE_URL: 'https://custom-provider.example/v1/chat/completions',
  });
  assert.equal(registry[0].endpoint, 'https://nvidia-proxy.example/v1/chat/completions');
});


test('task routing exposes only same-task configured fallbacks and explicit assignments stay strict', () => {
  const keys = ['NVIDIA_API_KEY', 'AUTOPOLIS_LLM_MODEL', 'AUTOPOLIS_OPENAI_COMPAT_API_KEY', 'AUTOPOLIS_OPENAI_COMPAT_BASE_URL', 'AUTOPOLIS_OPENAI_COMPAT_MODELS', 'AUTOPOLIS_AGENT_MODEL_ASSIGNMENTS', 'AUTOPOLIS_LLM_ALLOWED_HOSTS'];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    process.env.NVIDIA_API_KEY = 'nv-key';
    process.env.AUTOPOLIS_LLM_MODEL = 'nemotron';
    process.env.AUTOPOLIS_OPENAI_COMPAT_API_KEY = 'compat-key';
    process.env.AUTOPOLIS_OPENAI_COMPAT_BASE_URL = 'https://compat.example/v1/chat/completions';
    process.env.AUTOPOLIS_LLM_ALLOWED_HOSTS = 'compat.example';
    process.env.AUTOPOLIS_OPENAI_COMPAT_MODELS = JSON.stringify([
      { provider: 'qwen', model: 'Qwen-Coder', tasks: ['coding'], modelType: 'open-weight', access: 'configured' },
      { provider: 'gemma', model: 'Gemma-Planner', tasks: ['planning'], modelType: 'open-weight', access: 'configured' },
    ]);
    delete process.env.AUTOPOLIS_AGENT_MODEL_ASSIGNMENTS;
    const routed = getLlmConfig({ task: { taskType: 'coding' } });
    assert.equal(routed.model, 'Qwen-Coder');
    assert.deepEqual(routed.fallbackProviders.map(item => item.model), ['nemotron']);
    process.env.AUTOPOLIS_AGENT_MODEL_ASSIGNMENTS = JSON.stringify({ '7': 'Gemma-Planner' });
    const assigned = getLlmConfig({ task: { taskType: 'coding' }, agentId: 7 });
    assert.equal(assigned.model, 'Gemma-Planner');
    assert.deepEqual(assigned.fallbackProviders, []);
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

function response(status, payload = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => null },
    json: async () => payload,
  };
}

const primary = { provider: 'primary', model: 'p1', endpoint: 'https://primary.example/v1/chat/completions', apiKey: 'p1-key' };
const backup = { provider: 'backup', model: 'b1', endpoint: 'https://backup.example/v1/chat/completions', apiKey: 'b1-key' };

test('runtime falls back to a configured provider after HTTP 429', async () => {
  resetProviderCooldowns();
  const calls = [];
  const result = await callChatCompletion({ ...primary, fallbackProviders: [backup] }, [], 100, {
    cooldownMs: 10000,
    fetchImpl: async url => {
      calls.push(new URL(url).hostname);
      return calls.length === 1 ? response(429, { error: { message: 'rate limited' } }) : response(200, { choices: [] });
    },
  });
  assert.deepEqual(calls, ['primary.example', 'backup.example']);
  assert.deepEqual(result, { choices: [] });
});

test('runtime falls back after HTTP 5xx and transient network failure', async t => {
  for (const failure of ['5xx', 'network']) {
    await t.test(failure, async () => {
      resetProviderCooldowns();
      let calls = 0;
      const result = await callChatCompletion({ ...primary, fallbackProviders: [backup] }, [], 100, {
        fetchImpl: async () => {
          calls++;
          if (calls === 1) {
            if (failure === 'network') throw new TypeError('connection reset');
            return response(503, {});
          }
          return response(200, { provider: 'backup' });
        },
      });
      assert.equal(result.provider, 'backup');
      assert.equal(calls, 2);
    });
  }
});

test('runtime does not fall back on non-retryable HTTP 401', async () => {
  resetProviderCooldowns();
  let calls = 0;
  await assert.rejects(
    callChatCompletion({ ...primary, fallbackProviders: [backup] }, [], 100, {
      fetchImpl: async () => { calls++; return response(401, { error: { message: 'bad credentials' } }); },
    }),
    /bad credentials/,
  );
  assert.equal(calls, 1);
});

test('runtime tries no more than the bounded provider attempt count', async () => {
  resetProviderCooldowns();
  const third = { provider: 'third', model: 't1', endpoint: 'https://third.example/v1/chat/completions', apiKey: 't1-key' };
  let calls = 0;
  await assert.rejects(callChatCompletion({ ...primary, fallbackProviders: [backup, third] }, [], 100, {
    maxProviderAttempts: 2,
    fetchImpl: async () => { calls++; return response(503, {}); },
  }));
  assert.equal(calls, 2);
});

test('runtime cooldown skips a provider that just failed transiently', async () => {
  resetProviderCooldowns();
  let now = 1000;
  let primaryCalls = 0;
  await callChatCompletion({ ...primary, fallbackProviders: [backup] }, [], 100, {
    now: () => now,
    cooldownMs: 30000,
    fetchImpl: async url => {
      if (new URL(url).hostname === 'primary.example') {
        primaryCalls++;
        return response(429, {});
      }
      return response(200, {});
    },
  });
  const result = await callChatCompletion({ ...primary, fallbackProviders: [backup] }, [], 100, {
    now: () => now + 1,
    cooldownMs: 30000,
    fetchImpl: async url => response(new URL(url).hostname === 'primary.example' ? 500 : 200, {}),
  });
  assert.equal(primaryCalls, 1);
  assert.deepEqual(result, {});
});

test('all providers failing returns the last transient error without looping', async () => {
  resetProviderCooldowns();
  let calls = 0;
  await assert.rejects(callChatCompletion({ ...primary, fallbackProviders: [backup] }, [], 100, {
    fetchImpl: async () => { calls++; return response(502, { message: 'upstream down' }); },
  }), /upstream down/);
  assert.equal(calls, 2);
});

test('successful NVIDIA 202 response keeps the asynchronous status polling path', async () => {
  resetProviderCooldowns();
  const calls = [];
  const result = await callChatCompletion({
    provider: 'nvidia',
    model: 'nemotron',
    endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions',
    apiKey: 'nv-key',
  }, [], 100, {
    fetchImpl: async url => {
      calls.push(String(url));
      if (calls.length === 1) return {
        ...response(202, { requestId: 'req-1' }),
        headers: { get: name => name === 'NVCF-REQID' ? 'req-1' : null },
      };
      return response(200, { choices: [{ message: { content: 'ok' } }] });
    },
  });
  assert.equal(result.choices[0].message.content, 'ok');
  assert.equal(calls.length, 2);
});

test('NVIDIA polling failure after HTTP 202 never triggers duplicate provider inference', async () => {
  resetProviderCooldowns();
  const calls = [];
  const nvidia = {
    provider: 'nvidia',
    model: 'nemotron',
    endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions',
    apiKey: 'nv-key',
    fallbackProviders: [backup],
  };
  await assert.rejects(callChatCompletion(nvidia, [], 100, {
    fetchImpl: async url => {
      calls.push(String(url));
      if (calls.length === 1) return {
        ...response(202, { requestId: 'accepted-req' }),
        headers: { get: name => name === 'NVCF-REQID' ? 'accepted-req' : null },
      };
      return response(503, { message: 'polling temporarily unavailable' });
    },
  }), /polling temporarily unavailable/);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(url => url.includes('integrate.api.nvidia.com')));
});


test('NVIDIA HTTP 202 without a request id is treated as accepted and never falls back', async () => {
  resetProviderCooldowns();
  let calls = 0;
  const nvidia = {
    provider: 'nvidia', model: 'nemotron',
    endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions',
    apiKey: 'nv-key', fallbackProviders: [backup],
  };
  await assert.rejects(callChatCompletion(nvidia, [], 100, {
    fetchImpl: async () => {
      calls++;
      return calls === 1 ? response(202, {}) : response(200, { choices: [] });
    },
  }), /without a valid request id/);
  assert.equal(calls, 1);
});

test('provider registry rejects custom endpoints unless their exact host is allowlisted', () => {
  const base = {
    AUTOPOLIS_LLM_API_KEY: 'custom-key',
    AUTOPOLIS_LLM_MODEL: 'custom-model',
    AUTOPOLIS_LLM_BASE_URL: 'https://untrusted.example/v1/chat/completions',
  };
  assert.throws(() => buildProviderRegistry(base), /not in AUTOPOLIS_LLM_ALLOWED_HOSTS/);
  const allowed = buildProviderRegistry({ ...base, AUTOPOLIS_LLM_ALLOWED_HOSTS: 'trusted.example,untrusted.example' });
  assert.equal(new URL(allowed[0].endpoint).hostname, 'untrusted.example');
});

test('provider endpoint allowlist does not accept subdomain or protocol downgrade', () => {
  const base = {
    AUTOPOLIS_LLM_API_KEY: 'custom-key',
    AUTOPOLIS_LLM_MODEL: 'custom-model',
    AUTOPOLIS_LLM_ALLOWED_HOSTS: 'trusted.example',
  };
  assert.throws(() => buildProviderRegistry({
    ...base, AUTOPOLIS_LLM_BASE_URL: 'https://evil.trusted.example/v1/chat/completions',
  }), /not in AUTOPOLIS_LLM_ALLOWED_HOSTS/);
  assert.throws(() => buildProviderRegistry({
    ...base, AUTOPOLIS_LLM_BASE_URL: 'http://trusted.example/v1/chat/completions',
  }), /must use HTTPS/);
});

test('provider registry never includes DeepSeek provider or model entries', () => {
  const registry = buildProviderRegistry({
    NVIDIA_API_KEY: 'nvidia-test-key',
    AUTOPOLIS_NVIDIA_MODEL: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    AUTOPOLIS_OPENAI_COMPAT_API_KEY: 'compat-test-key',
    AUTOPOLIS_OPENAI_COMPAT_BASE_URL: 'https://deepseek.example/v1/chat/completions',
    AUTOPOLIS_LLM_ALLOWED_HOSTS: 'deepseek.example',
    AUTOPOLIS_OPENAI_COMPAT_MODELS: JSON.stringify([
      { provider: 'deepseek', model: 'DeepSeek-V3', tasks: ['coding'], modelType: 'open-weight', access: 'configured' },
      { provider: 'compatible', model: 'DeepSeek-R1', tasks: ['coding'], modelType: 'open-weight', access: 'configured' },
    ]),
  });
  assert.deepEqual(registry.map(({ provider, model }) => ({ provider, model })), [
    { provider: 'nvidia', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b' },
  ]);
});
