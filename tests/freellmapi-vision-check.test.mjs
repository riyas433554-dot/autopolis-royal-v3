import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../tools/manual/freellmapi-vision-check.mjs', import.meta.url));

test('FreeLLMAPI smoke script checks model registry and makes a real image request', () => {
  const syntax = spawnSync(process.execPath, ['--check', script], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr || syntax.stdout);
  const source = readFileSync(script, 'utf8');
  assert.match(source, /\/v1\/models/);
  assert.match(source, /\/v1\/chat\/completions/);
  assert.match(source, /image_url/);
  assert.match(source, /FREELLMAPI_API_KEY/);
  assert.match(source, /Add an OpenAI provider API key/);
  assert.doesNotMatch(source, /console\.log\([^\n]*key/i);
});
