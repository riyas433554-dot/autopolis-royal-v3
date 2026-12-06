import test from 'node:test';
import assert from 'node:assert/strict';
import { getLlmConfig, callChatCompletion } from '../api/llm-runtime.js';

test('local OpenAI-compatible vision endpoint works without an API key', async () => {
  const saved = {
    key: process.env.AUTOPOLIS_LLM_API_KEY,
    nvidia: process.env.NVIDIA_API_KEY,
    base: process.env.AUTOPOLIS_LLM_BASE_URL,
    model: process.env.AUTOPOLIS_LLM_MODEL,
  };
  try {
    delete process.env.AUTOPOLIS_LLM_API_KEY;
    delete process.env.NVIDIA_API_KEY;
    process.env.AUTOPOLIS_LLM_BASE_URL = 'http://127.0.0.1:3001/v1/chat/completions';
    process.env.AUTOPOLIS_LLM_MODEL = 'local-vision-model';
    const config = getLlmConfig();
    assert.equal(config.provider, 'local');
    assert.equal(config.apiKey, '');
    let captured;
    const response = await callChatCompletion(config, [{
      role: 'user',
      content: [
        { type: 'text', text: 'Describe this image.' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } },
      ],
    }], 128, {
      fetchImpl: async (_url, init) => {
        captured = init;
        return new Response(JSON.stringify({ choices: [{ message: { content: 'A red car on a road.' } }] }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      },
    });
    assert.equal(response.choices[0].message.content, 'A red car on a road.');
    assert.equal(captured.headers.Authorization, undefined);
    assert.match(captured.body, /image_url/);
  } finally {
    for (const [key, value] of Object.entries({
      AUTOPOLIS_LLM_API_KEY: saved.key,
      NVIDIA_API_KEY: saved.nvidia,
      AUTOPOLIS_LLM_BASE_URL: saved.base,
      AUTOPOLIS_LLM_MODEL: saved.model,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('remote endpoints still require an API key', async () => {
  await assert.rejects(
    callChatCompletion({ apiKey: '', model: 'remote-model', endpoint: 'https://example.com/v1/chat/completions' }, [], 128),
    /not configured/,
  );
});
