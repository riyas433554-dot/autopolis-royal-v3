import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRepositoryPath, readRepositoryFile } from '../api/repository-access.js';

test('normalizes safe repository paths', () => {
  assert.equal(normalizeRepositoryPath('src/worker/task-runner.js'), 'src/worker/task-runner.js');
  assert.equal(normalizeRepositoryPath('.github/workflows/ci.yml'), '.github/workflows/ci.yml');
});

test('rejects traversal, absolute paths, empty segments and secret files', () => {
  for (const path of ['../.env', '/etc/passwd', 'src/../server.js', 'src//file.js', '.env', 'config/.env.production', '']) {
    assert.throws(() => normalizeRepositoryPath(path));
  }
});

test('reads a file only from the fixed public repository and main ref', async () => {
  let requestedUrl = '';
  const result = await readRepositoryFile('api/agent-run.js', {
    fetchImpl: async url => {
      requestedUrl = String(url);
      return { status: 200, ok: true, text: async () => 'export default true;' };
    },
  });

  assert.equal(requestedUrl, 'https://raw.githubusercontent.com/riyas433554-dot/autopolis-royal-v3/main/api/agent-run.js');
  assert.equal(result.content, 'export default true;');
  assert.equal(result.truncated, false);
});

test('truncates oversized source files and reports the original size', async () => {
  const content = 'x'.repeat(13000);
  const result = await readRepositoryFile('server.js', {
    fetchImpl: async () => ({ status: 200, ok: true, text: async () => content }),
  });

  assert.equal(result.content.length, 12000);
  assert.equal(result.total_chars, 13000);
  assert.equal(result.truncated, true);
});

test('reports missing repository files clearly', async () => {
  await assert.rejects(
    readRepositoryFile('missing.js', {
      fetchImpl: async () => ({ status: 404, ok: false, text: async () => '' }),
    }),
    /not found on main/,
  );
});
