import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const manualScript = fileURLToPath(new URL('../tools/manual/vision-provider-smoke.mjs', import.meta.url));

test('manual vision smoke command is syntax-valid and stays outside Node test auto-discovery', () => {
  const result = spawnSync(process.execPath, ['--check', manualScript], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(basename(manualScript), 'vision-provider-smoke.mjs');
  const source = await import('node:fs/promises').then(fs => fs.readFile(manualScript, 'utf8'));
  assert.match(source, /did not demonstrate image understanding/);
  assert.match(source, /cannotInspect\.some/);
});
