import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_RESOURCE_FILE_BYTES, safeResourceFilename, validateResourceFile, isResourceOwner } from '../api/resource-file-policy.js';

test('accepts supported image, video, audio and document files within the size limit', () => {
  for (const mime_type of ['image/jpeg', 'video/mp4', 'audio/wav', 'application/pdf', 'text/plain', 'model/gltf-binary', 'application/octet-stream']) {
    assert.equal(validateResourceFile({ file_name: 'shot.ext', mime_type, size_bytes: 1024 }).ok, true);
  }
});

test('rejects active HTML and unsupported executable content', () => {
  assert.equal(validateResourceFile({ file_name: 'x.html', mime_type: 'text/html', size_bytes: 10 }).ok, false);
  assert.equal(validateResourceFile({ file_name: 'x.svg', mime_type: 'image/svg+xml', size_bytes: 10 }).ok, false);
  assert.equal(validateResourceFile({ file_name: 'x.js', mime_type: 'application/javascript', size_bytes: 10 }).ok, false);
  assert.equal(validateResourceFile({ file_name: 'x.exe', mime_type: 'application/x-msdownload', size_bytes: 10 }).ok, false);
});

test('rejects empty, invalid and oversized files', () => {
  assert.equal(validateResourceFile({ file_name: 'x.png', mime_type: 'image/png', size_bytes: 0 }).ok, false);
  assert.equal(validateResourceFile({ file_name: 'x.png', mime_type: 'image/png', size_bytes: MAX_RESOURCE_FILE_BYTES + 1 }).ok, false);
  assert.equal(validateResourceFile({ file_name: 'x.png', mime_type: 'image/png', size_bytes: 'NaN' }).ok, false);
});

test('normalizes filenames and strips path traversal segments', () => {
  assert.equal(safeResourceFilename('../../scene board!.png'), 'scene_board_.png');
});

test('requires the lifecycle owner token for file operations', () => {
  assert.equal(isResourceOwner({ headers: { authorization: 'Bearer secret' } }, { AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN: 'secret' }), true);
  assert.equal(isResourceOwner({ headers: { authorization: 'Bearer wrong' } }, { AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN: 'secret' }), false);
  assert.equal(isResourceOwner({ headers: {} }, { AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN: '' }), false);
});
