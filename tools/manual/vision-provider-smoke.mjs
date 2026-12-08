import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { getLlmConfig, callChatCompletion, responseText } from '../../api/llm-runtime.js';

if (!process.env.AUTOPOLIS_LLM_API_KEY && process.env.FREELLMAPI_API_KEY) process.env.AUTOPOLIS_LLM_API_KEY = process.env.FREELLMAPI_API_KEY;
process.env.AUTOPOLIS_LLM_BASE_URL ||= 'http://localhost:3001/v1/chat/completions';
process.env.AUTOPOLIS_LLM_MODEL ||= 'auto';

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
if (!config.provider || !config.apiKey || !config.model) {
  throw new Error('FreeLLMAPI local runtime is not configured. Set FREELLMAPI_API_KEY (the unified key from its dashboard).');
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

console.log(JSON.stringify({
  test: 'vision-image-input',
  provider: config.provider,
  model: config.model,
  endpoint: config.endpoint,
  image_bytes: bytes.length,
  response: answer,
  verified: true,
}, null, 2));
