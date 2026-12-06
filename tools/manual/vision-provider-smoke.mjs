import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { getLlmConfig, callChatCompletion, responseText } from '../../api/llm-runtime.js';

const imagePath = process.argv[2];
if (!imagePath) {
  console.error('Usage: node tools/manual/vision-provider-smoke.mjs /absolute/path/to/test-image.png');
  process.exit(2);
}

const mimeByExt = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const mime = mimeByExt[extname(imagePath).toLowerCase()];
if (!mime) throw new Error('Supported image formats: PNG, JPG, JPEG, WEBP, GIF');

const bytes = await readFile(resolve(imagePath));
if (!bytes.length || bytes.length > 5 * 1024 * 1024) {
  throw new Error('Test image must be non-empty and at most 5 MiB');
}

const config = getLlmConfig();
const endpoint = new URL(config.endpoint);
const localHttp = endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(endpoint.hostname);
if (!config.provider || (!config.apiKey && !localHttp) || !config.model) {
  throw new Error('LLM runtime is not configured. Set AUTOPOLIS_LLM_MODEL and configure an API key unless the endpoint is local HTTP.');
}

const imageUrl = 'data:' + mime + ';base64,' + bytes.toString('base64');
const result = await callChatCompletion(config, [{
  role: 'user',
  content: [
    { type: 'text', text: 'Vision capability smoke test: describe the main visible objects and dominant colours in this image. If you cannot inspect the image, say so explicitly.' },
    { type: 'image_url', image_url: { url: imageUrl } },
  ],
}], 512, { temperature: 0 });

const answer = responseText(result);
if (!answer) throw new Error('Provider returned HTTP success but no text answer; image-input capability is NOT verified.');
const cannotInspect = [
  /cannot (?:see|view|inspect|access) (?:the )?image/i,
  /can't (?:see|view|inspect|access) (?:the )?image/i,
  /unable to (?:see|view|inspect|access) (?:the )?image/i,
  /image (?:is not|isn't) (?:available|accessible)/i,
  /no image (?:was|is) (?:provided|attached|available)/i,
];
if (cannotInspect.some(pattern => pattern.test(answer))) {
  throw new Error('Provider returned text but did not demonstrate image understanding; vision capability is NOT verified.');
}

console.log(JSON.stringify({
  test: 'vision-image-input',
  provider: config.provider,
  model: config.model,
  endpoint: config.endpoint,
  image_bytes: bytes.length,
  response: answer,
  verified: true,
}, null, 2));
