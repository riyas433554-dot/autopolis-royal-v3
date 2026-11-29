import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProviderRegistry, routeModelForTask } from '../api/provider-router.js';

const env = {
  NVIDIA_API_KEY: 'nv-test',
  AUTOPOLIS_LLM_MODEL: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
  AUTOPOLIS_OPENAI_COMPAT_API_KEY: 'compat-test',
  AUTOPOLIS_OPENAI_COMPAT_BASE_URL: 'https://models.example/v1/chat/completions',
  AUTOPOLIS_OPENAI_COMPAT_MODELS: JSON.stringify([
    { provider: 'qwen', model: 'Qwen/Qwen3-Coder', tasks: ['coding'], access: 'free-tier' },
    { provider: 'gemma', model: 'google/gemma-3-27b-it', tasks: ['planning'], access: 'free-tier' },
  ]),
};

test('registry includes configured NVIDIA and compatible Gemma/Qwen models with declared access', () => {
  const registry = buildProviderRegistry(env);
  assert.equal(registry.length, 3);
  assert.equal(registry.find(item => item.provider === 'qwen').access, 'free-tier');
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
      { provider: 'qwen', model: 'Qwen-Coder', tasks: ['coding'] },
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
      { provider: 'qwen', model: 'Qwen-Coder', tasks: ['coding'] },
    ]),
    AUTOPOLIS_PROVIDER_QWEN_API_KEY: 'qwen-secret',
    AUTOPOLIS_PROVIDER_QWEN_BASE_URL: 'https://qwen.example/v1/chat/completions',
  });
  assert.equal(registry[0].apiKey, 'qwen-secret');
  assert.equal(registry[0].endpoint, 'https://qwen.example/v1/chat/completions');
});
