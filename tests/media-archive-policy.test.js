import test from 'node:test';
import assert from 'node:assert/strict';
import { canDeleteArtifact } from '../api/media-archive-policy.js';

const receipt = {
  verified: true,
  uri: 'https://archive.example.test/autopolis/job-123/output.mp4',
  source_sha256: 'a'.repeat(64),
  archive_sha256: 'a'.repeat(64),
  source_size_bytes: 4096,
  archive_size_bytes: 4096,
  verified_at: '2026-11-30T12:00:00.000Z',
};

test('expired intermediate artifacts can be removed without archive', () => {
  assert.equal(canDeleteArtifact({ retentionClass: 'intermediate', retentionExpired: true }), true);
});

test('final artifact is protected until archive receipt is verified', () => {
  assert.equal(canDeleteArtifact({ retentionClass: 'final', retentionExpired: true }), false);
});

test('final artifact can be removed only with complete verified archive receipt', () => {
  assert.equal(canDeleteArtifact({ retentionClass: 'final', retentionExpired: true, archiveReceipt: receipt }), true);
});

test('final artifact remains protected when archive checksum or size is invalid', () => {
  assert.equal(canDeleteArtifact({ retentionClass: 'final', retentionExpired: true, archiveReceipt: { ...receipt, archive_sha256: 'bad' } }), false);
  assert.equal(canDeleteArtifact({ retentionClass: 'final', retentionExpired: true, archiveReceipt: { ...receipt, archive_size_bytes: 0 } }), false);
  assert.equal(canDeleteArtifact({ retentionClass: 'final', retentionExpired: true, archiveReceipt: { ...receipt, uri: 'http://archive.example.test/file' } }), false);
});

test('non-expired artifacts are retained regardless of archive receipt', () => {
  assert.equal(canDeleteArtifact({ retentionClass: 'intermediate', retentionExpired: false }), false);
  assert.equal(canDeleteArtifact({ retentionClass: 'final', retentionExpired: false, archiveReceipt: receipt }), false);
});

test('unknown retention classes fail closed', () => {
  assert.equal(canDeleteArtifact({ retentionClass: 'unknown', retentionExpired: true, archiveReceipt: receipt }), false);
});

test('malformed non-string checksum fields fail closed without throwing', () => {
  assert.equal(canDeleteArtifact({ retentionClass: 'final', retentionExpired: true, archiveReceipt: { ...receipt, source_sha256: 123 } }), false);
});
