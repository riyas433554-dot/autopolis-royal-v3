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

test('reads a selected source range only from the fixed public repository and main ref', async () => {
  let requestedUrl = '';
  const result = await readRepositoryFile('api/agent-run.js', {
    fetchImpl: async url => {
      requestedUrl = String(url);
      return { status: 200, ok: true, text: async () => 'line one\nline two\nline three' };
    },
    startLine: 2,
    maxLines: 1,
  });

  assert.equal(requestedUrl, 'https://raw.githubusercontent.com/riyas433554-dot/autopolis-royal-v3/main/api/agent-run.js');
  assert.equal(result.content, 'line two');
  assert.equal(result.line_start, 2);
  assert.equal(result.line_end, 2);
  assert.equal(result.has_more, true);
  assert.equal(result.next_start_line, 3);
});

test('truncates oversized source chunks and reports the next readable line', async () => {
  const content = Array.from({ length: 120 }, () => 'x'.repeat(100)).join('\n');
  const result = await readRepositoryFile('server.js', {
    fetchImpl: async () => ({ status: 200, ok: true, text: async () => content }),
    maxLines: 120,
  });

  assert.equal(result.content.length, 9000);
  assert.equal(result.truncated, true);
  assert.equal(result.has_more, true);
  assert.equal(result.next_start_line, result.line_end + 1);
});

test('rejects invalid source ranges before fetching', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return { status: 200, ok: true, text: async () => '' }; };
  await assert.rejects(readRepositoryFile('server.js', { fetchImpl, startLine: 0 }), /start_line/);
  await assert.rejects(readRepositoryFile('server.js', { fetchImpl, maxLines: 201 }), /max_lines/);
  assert.equal(calls, 0);
});

test('reports missing repository files clearly', async () => {
  await assert.rejects(
    readRepositoryFile('missing.js', {
      fetchImpl: async () => ({ status: 404, ok: false, text: async () => '' }),
    }),
    /not found on main/,
  );
});
