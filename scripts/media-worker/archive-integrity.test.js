import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { computeFileMd5 } from './archive-integrity.js';

test('computes base64 Content-MD5 and hex ETag for the actual file bytes', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'archive-integrity-'));
  const file = path.join(dir, 'sample.bin');
  try {
    await writeFile(file, 'hello');
    assert.deepEqual(await computeFileMd5(file), {
      contentMd5: 'XUFAKrxLKna5cZ2REBfFkg==',
      hex: '5d41402abc4b2a76b9719d911017c592',
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
