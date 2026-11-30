import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCompanyArtifactFallback } from '../api/company-artifact-fallback.js';

test('returns no fallback when task has no saved artifact files', () => {
  assert.equal(buildCompanyArtifactFallback({ task: { title: 'Empty' }, files: [] }), '');
});

test('builds a truthful private source handoff from saved files', () => {
  const output = buildCompanyArtifactFallback({
    task: { title: 'Website delivery', deliverable_type: 'website' },
    files: [
      { path: 'README.md', size_bytes: 123 },
      { path: 'src/App.tsx', size_bytes: 456 },
    ],
  });
  assert.match(output, /Private company source package prepared: Website delivery/);
  assert.match(output, /Saved source files: 2/);
  assert.match(output, /README\.md \(123 bytes\)/);
  assert.match(output, /src\/App\.tsx \(456 bytes\)/);
  assert.match(output, /No build, render, test, deployment/);
  assert.match(output, /remain private/);
});

test('ignores malformed file entries and caps displayed path count', () => {
  const files = [{ path: '' }, ...Array.from({ length: 40 }, (_, i) => ({ path: 'file-' + i }))];
  const output = buildCompanyArtifactFallback({ task: {}, files });
  assert.match(output, /Saved source files: 30/);
  assert.doesNotMatch(output, /file-39/);
});
