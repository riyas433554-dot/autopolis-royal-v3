#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';

const imagePath = process.argv[2];
if (!imagePath) {
  console.error('Usage: FREELLMAPI_API_KEY=... node tools/manual/freellmapi-vision-check.mjs /path/to/test-image.png');
  process.exit(2);
}
const key = process.env.FREELLMAPI_API_KEY || process.env.AUTOPOLIS_LLM_API_KEY;
if (!key) throw new Error('Set FREELLMAPI_API_KEY to the unified key from the FreeLLMAPI dashboard.');
const base = (process.env.FREELLMAPI_BASE_URL || 'http://127.0.0.1:3001').replace(/\/$/, '');
const bytes = await fs.readFile(path.resolve(imagePath));
if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new Error('Image must be 1 byte–5 MiB.');
const ext = path.extname(imagePath).toLowerCase();
const mime = ({'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp'}[ext]);
if (!mime) throw new Error('Use PNG, JPG, JPEG or WEBP.');

const headers = { Authorization: 'Bearer ' + key, Accept: 'application/json' };
const modelsResponse = await fetch(base + '/v1/models', { headers });
if (!modelsResponse.ok) throw new Error('GET /v1/models failed: HTTP ' + modelsResponse.status);
const registry = await modelsResponse.json();
const models = Array.isArray(registry.data) ? registry.data : (Array.isArray(registry.models) ? registry.models : []);
const hints = models.map(item => {
  const id = String(item.id || item.name || '');
  const metadata = JSON.stringify(item).toLowerCase();
  const hinted = /vision|multimodal|image|visual|vl\b|gpt-4o|gemini|pixtral|llava/.test(id.toLowerCase() + ' ' + metadata);
  return { id, vision_hint: hinted };
}).filter(item => item.id);
console.log('MODEL_REGISTRY ' + JSON.stringify(hints));

const response = await fetch(base + '/v1/chat/completions', {
  method: 'POST',
  headers: { ...headers, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: process.env.AUTOPOLIS_LLM_MODEL || 'auto',
    max_tokens: 256,
    temperature: 0,
    messages: [{ role: 'user', content: [
      { type: 'text', text: 'Describe the main visible object and two dominant colours in this image in one sentence. Do not guess if you cannot inspect it.' },
      { type: 'image_url', image_url: { url: 'data:' + mime + ';base64,' + bytes.toString('base64') } }
    ] }]
  })
});
const payload = await response.json().catch(() => ({}));
if (!response.ok) {
  if (response.status === 422 || /no_vision_model|vision/i.test(JSON.stringify(payload))) {
    console.error('NO_VISION_MODEL: Add an OpenAI provider API key in the FreeLLMAPI dashboard, then enable a vision-capable model in its routing/fallback chain. Do not paste the key into chat or Git.');
  }
  throw new Error('Image call failed: HTTP ' + response.status + ' ' + JSON.stringify(payload).slice(0, 1000));
}
const choice = payload.choices?.[0]?.message?.content;
const description = Array.isArray(choice) ? choice.map(x => x.text || '').join(' ') : String(choice || '');
if (!description.trim() || /cannot (see|view|inspect)|unable to (see|view|inspect)/i.test(description)) {
  throw new Error('Provider returned no demonstrated image understanding: ' + description);
}
console.log('VISION_OK model=' + (payload.model || 'auto') + ' description=' + description.replace(/\s+/g, ' ').trim());
