import test from 'node:test';
import assert from 'node:assert/strict';
import { createR2PresignedUrl } from '../api/media-archive-r2.js';

const env = {
  MEDIA_ARCHIVE_R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
  MEDIA_ARCHIVE_R2_BUCKET: 'autopolis-archive',
  MEDIA_ARCHIVE_R2_ACCESS_KEY_ID: 'test-access-key',
  MEDIA_ARCHIVE_R2_SECRET_ACCESS_KEY: 'test-secret-key',
};

test('creates deterministic HTTPS presigned PUT URL scoped to one archive object', () => {
  const result = createR2PresignedUrl({
    method: 'PUT',
    key: 'media-tool-jobs/123e4567-e89b-12d3-a456-426614174000/final/master.mp4',
    env,
    now: new Date('2026-11-30T12:00:00.000Z'),
  });
  const url = new URL(result.url);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.hostname, env.MEDIA_ARCHIVE_R2_ACCOUNT_ID + '.r2.cloudflarestorage.com');
  assert.equal(url.pathname, '/autopolis-archive/media-tool-jobs/123e4567-e89b-12d3-a456-426614174000/final/master.mp4');
  assert.equal(url.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
  assert.match(url.searchParams.get('X-Amz-Credential'), /\/auto\/s3\/aws4_request$/);
  assert.equal(url.searchParams.get('X-Amz-Expires'), '900');
  assert.equal(url.searchParams.get('X-Amz-SignedHeaders'), 'host');
  assert.match(url.searchParams.get('X-Amz-Signature'), /^[a-f0-9]{64}$/);
  assert.match(result.object_uri, /^https:\/\//);
});

test('rejects unsafe archive object keys', () => {
  assert.throws(() => createR2PresignedUrl({ method: 'PUT', key: '../private.txt', env, now: new Date() }), /unsafe archive key/i);
});

test('requires all R2 credentials before signing', () => {
  assert.throws(() => createR2PresignedUrl({ method: 'PUT', key: 'media-tool-jobs/123e4567-e89b-12d3-a456-426614174000/safe-file.mp4', env: {}, now: new Date() }), /archive R2 configuration/i);
});

test('signs GET downloads and rejects unsupported methods', () => {
  const get = createR2PresignedUrl({ method: 'GET', key: 'media-tool-jobs/123e4567-e89b-12d3-a456-426614174000/final/master.mp4', env, now: new Date('2026-11-30T12:00:00.000Z') });
  assert.equal(new URL(get.url).searchParams.get('X-Amz-SignedHeaders'), 'host');
  assert.throws(() => createR2PresignedUrl({ method: 'DELETE', key: 'media-tool-jobs/123e4567-e89b-12d3-a456-426614174000/final/master.mp4', env, now: new Date() }), /method/i);
});
