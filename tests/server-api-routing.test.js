import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Render HTTP server registers the model leaderboard endpoint used by Operations', async () => {
  const server = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  const operations = await readFile(new URL('../src/pages/Operations.tsx', import.meta.url), 'utf8');

  assert.match(operations, /\/api\/model-leaderboard/);
  assert.match(server, /['"]model-leaderboard['"]/);
});

test('Render API authenticates owner sessions and the browser sends its Supabase access token', async () => {
  const server = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  const apiClient = await readFile(new URL('../src/lib/api.ts', import.meta.url), 'utf8');

  assert.match(server, /authorizeOwnerRequest\(mockReq, supabase\)/);
  assert.match(server, /!authExempt/);
  assert.match(apiClient, /supabase\.auth\.getSession\(\)/);
  assert.match(apiClient, /Authorization: 'Bearer ' \+ session\.access_token/);
});
