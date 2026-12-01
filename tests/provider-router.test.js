import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProviderRegistry, routeModelForTask } from '../api/provider-router.js';

const env = {
  NVIDIA_API_KEY: 'nv-test',
  AUTOPOLIS_LLM_MODEL: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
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
  });
  assert.equal(registry[0].apiKey, 'qwen-secret');
  assert.equal(registry[0].endpoint, 'https://qwen.example/v1/chat/completions');
});

test('free-quota and limited hosted models are excluded from the active open-weight registry', () => {
  const registry = buildProviderRegistry({
    NVIDIA_API_KEY: 'nv-key',
    AUTOPOLIS_OPENAI_COMPAT_API_KEY: 'shared-key',
    AUTOPOLIS_OPENAI_COMPAT_BASE_URL: 'https://hosted.example/v1/chat/completions',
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
    AUTOPOLIS_OPENAI_COMPAT_MODELS: JSON.stringify([
      { provider: 'qwen', model: 'Qwen-Open', tasks: ['coding'], modelType: 'open-weight', access: 'self-hosted' },
    ]),
  });
  assert.equal(registry.some(item => item.provider === 'nvidia'), false);
  assert.equal(registry[0].provider, 'qwen');
});

test('Academy free-only registry requires an exact allowlist and excludes configured/paid models', async () => {
  const { buildAcademyFreeProviderRegistry } = await import('../api/provider-router.js');
  const freeEnv = {
    NVIDIA_API_KEY: 'nvidia-key',
    AUTOPOLIS_NVIDIA_ACCESS: 'configured',
    AUTOPOLIS_OPENAI_COMPAT_API_KEY: 'shared-key',
    AUTOPOLIS_OPENAI_COMPAT_BASE_URL: 'https://models.example/v1/chat/completions',
    AUTOPOLIS_OPENAI_COMPAT_MODELS: JSON.stringify([
      { provider: 'qwen-free', model: 'FreeQuota-Model', tasks: ['general'], modelType: 'open-weight', access: 'free-tier' },
      { provider: 'qwen-paid', model: 'Paid-Model', tasks: ['general'], modelType: 'open-weight', access: 'configured' },
    ]),
    AUTOPOLIS_ACADEMY_FREE_MODELS: JSON.stringify(['qwen-free:FreeQuota-Model']),
  };
  const registry = buildAcademyFreeProviderRegistry(freeEnv);
  assert.deepEqual(registry.map(item => item.provider + ':' + item.model), ['qwen-free:FreeQuota-Model']);
  assert.equal(registry[0].access, 'free-tier');
  assert.throws(() => buildAcademyFreeProviderRegistry({ ...freeEnv, AUTOPOLIS_ACADEMY_FREE_MODELS: '[]' }), /explicit free-model allowlist/);
  assert.throws(() => buildAcademyFreeProviderRegistry({ ...freeEnv, AUTOPOLIS_ACADEMY_FREE_MODELS: JSON.stringify(['qwen-paid:Paid-Model']) }), /No allowlisted quota-limited Academy model/);
});
