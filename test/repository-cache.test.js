import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCachedRepositoryFiles,
  formatCachedRepositoryFile,
} from '../api/repository-cache.js';

test('formats cached repository tree rows as exact file paths', () => {
  const result = formatCachedRepositoryFiles([
    { path: 'app/src/MainActivity.kt', sha: 'abc', bytes: 120 },
    { path: 'app/src/VyomApiClient.kt', sha: 'def', bytes: 80 },
    { path: 'README.md', sha: 'ghi', bytes: 40 },
  ], {
    repository: 'riyas433554-dot/vyom-android',
    ref: 'main',
    path: '',
    maxEntries: 2,
  });

  assert.equal(result.source, 'supabase-cache');
  assert.equal(result.snapshot_complete, false);
  assert.equal(result.has_more, true);
  assert.deepEqual(result.entries, [
    { name: 'MainActivity.kt', path: 'app/src/MainActivity.kt', type: 'file', size: 120 },
    { name: 'VyomApiClient.kt', path: 'app/src/VyomApiClient.kt', type: 'file', size: 80 },
  ]);
});

test('formats cached file content with bounded numbered lines', () => {
  const result = formatCachedRepositoryFile([{
    content: 'first\nsecond\nthird',
    sha: 'abc',
  }], {
    repository: 'riyas433554-dot/vyom-android',
    ref: 'main',
    path: 'app/src/MainActivity.kt',
    startLine: 2,
    maxLines: 1,
  });

  assert.equal(result.source, 'supabase-cache');
  assert.equal(result.content, '2: second');
  assert.equal(result.totalLines, 3);
  assert.deepEqual(result.lineRange, { start: 2, end: 2 });
  assert.equal(result.truncated, true);
});

test('returns null for cache misses so the caller can use a fallback', () => {
  assert.equal(formatCachedRepositoryFiles([], { repository: 'x', ref: 'main' }), null);
  assert.equal(formatCachedRepositoryFile([], { repository: 'x', ref: 'main', path: 'x.js' }), null);
});
