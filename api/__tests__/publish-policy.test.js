import test from 'node:test';
import assert from 'node:assert/strict';
import { getOwnerUploadPolicy, getPublishPolicy } from '../publish-policy.js';

test('defaults to draft and auto-publish off', () => {
  assert.deepEqual(getPublishPolicy({}), {
    mode: 'draft', autoPublish: false, allowed: false, reason: 'draft_or_nonpublic_mode',
  });
});

test('draft mode cannot upload even if auto-publish flag is true', () => {
  const policy = getPublishPolicy({ PUBLISH_MODE: 'draft', AUTO_PUBLISH: 'true' });
  assert.equal(policy.allowed, false);
  assert.equal(policy.reason, 'draft_or_nonpublic_mode');
});

test('private and unlisted modes are not public-auto-publish modes', () => {
  for (const mode of ['private', 'unlisted']) {
    assert.equal(getPublishPolicy({ PUBLISH_MODE: mode, AUTO_PUBLISH: 'true' }).allowed, false);
  }
});

test('public mode still requires explicit auto-publish flag', () => {
  const policy = getPublishPolicy({ PUBLISH_MODE: 'public', AUTO_PUBLISH: 'false' });
  assert.equal(policy.allowed, false);
  assert.equal(policy.reason, 'auto_publish_disabled');
});

test('invalid mode fails closed', () => {
  const policy = getPublishPolicy({ PUBLISH_MODE: 'publik', AUTO_PUBLISH: 'true' });
  assert.equal(policy.allowed, false);
  assert.equal(policy.mode, 'draft');
  assert.equal(policy.reason, 'invalid_publish_mode_fail_closed');
});

test('even public mode with auto-publish enabled cannot bypass owner release flow', () => {
  const policy = getPublishPolicy({ PUBLISH_MODE: 'public', AUTO_PUBLISH: 'true' });
  assert.equal(policy.allowed, false);
  assert.equal(policy.reason, 'owner_approval_required_separate_release_flow');
});

test('owner upload remains blocked in draft freeze even with explicit approval', () => {
  const policy = getOwnerUploadPolicy({ PUBLISH_MODE: 'draft', AUTO_PUBLISH: 'false' }, 'private');
  assert.equal(policy.allowed, false);
  assert.equal(policy.reason, 'publishing_freeze_draft_mode');
});

test('owner-approved upload can only be private or unlisted with auto-publish off', () => {
  assert.equal(getOwnerUploadPolicy({ PUBLISH_MODE: 'private', AUTO_PUBLISH: 'false' }, 'private').allowed, true);
  assert.equal(getOwnerUploadPolicy({ PUBLISH_MODE: 'unlisted', AUTO_PUBLISH: 'false' }, 'unlisted').allowed, true);
  assert.equal(getOwnerUploadPolicy({ PUBLISH_MODE: 'private', AUTO_PUBLISH: 'true' }, 'private').allowed, false);
  assert.equal(getOwnerUploadPolicy({ PUBLISH_MODE: 'private', AUTO_PUBLISH: 'false' }, 'unlisted').allowed, false);
  assert.equal(getOwnerUploadPolicy({ PUBLISH_MODE: 'public', AUTO_PUBLISH: 'false' }, 'public').allowed, false);
});
