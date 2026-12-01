import test from 'node:test';
import assert from 'node:assert/strict';
import { getLlmConfig } from '../api/llm-runtime.js';

const ENV_KEYS = [
  'AUTOPOLIS_LLM_API_KEY',
  'AUTOPOLIS_LLM_MODEL',
  'AUTOPOLIS_LLM_ACCESS',
  'AUTOPOLIS_OPENAI_COMPAT_API_KEY',
  'AUTOPOLIS_OPENAI_COMPAT_BASE_URL',
  'AUTOPOLIS_OPENAI_COMPAT_MODELS',
  'AUTOPOLIS_ACADEMY_FREE_MODELS',
  'AUTOPOLIS_AGENT_MODEL_ASSIGNMENTS',
];

function withEnv(values, callback) {
  const previous = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]));
  for (const key of ENV_KEYS) {
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
    else delete process.env[key];
  }
  try {
    return callback();
  } finally {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

const academyEnv = {
  AUTOPOLIS_LLM_API_KEY: 'paid-key',
  AUTOPOLIS_LLM_MODEL: 'paid-model',
  AUTOPOLIS_LLM_ACCESS: 'configured',
  AUTOPOLIS_OPENAI_COMPAT_API_KEY: 'quota-key',
  AUTOPOLIS_OPENAI_COMPAT_BASE_URL: 'https://quota-provider.example/v1/chat/completions',
  AUTOPOLIS_OPENAI_COMPAT_MODELS: JSON.stringify([
    { provider: 'gemma', model: 'free-strong-model', tasks: ['general'], modelType: 'open-weight', access: 'free-tier' },
  ]),
  AUTOPOLIS_ACADEMY_FREE_MODELS: JSON.stringify(['gemma:free-strong-model']),
  AUTOPOLIS_AGENT_MODEL_ASSIGNMENTS: JSON.stringify({ general: 'paid-model' }),
};

test('Academy free-only routing ignores paid model assignments and uses only exact free allowlist', () => {
  withEnv(academyEnv, () => {
    const config = getLlmConfig({ academyFreeOnly: true });
    assert.equal(config.provider, 'gemma');
    assert.equal(config.model, 'free-strong-model');
    assert.equal(config.access, 'free-tier');
    assert.equal(config.academyFreeOnly, true);
  });
});

test('Academy free-only routing fails closed when no explicit free model allowlist exists', () => {
  withEnv({ ...academyEnv, AUTOPOLIS_ACADEMY_FREE_MODELS: undefined }, () => {
    assert.throws(() => getLlmConfig({ academyFreeOnly: true }), /explicit free-model allowlist/);
  });
});
