const VALID_MODES = new Set(['draft', 'private', 'unlisted', 'public']);

export function getPublishPolicy(env = process.env) {
  const mode = String(env.PUBLISH_MODE || 'draft').trim().toLowerCase();
  const autoPublish = String(env.AUTO_PUBLISH || 'false').trim().toLowerCase() === 'true';
  const modeValid = VALID_MODES.has(mode);
  // Render callback must never directly publish publicly; owner-controlled release is separate.
  const allowed = false;
  return {
    mode: modeValid ? mode : 'draft',
    autoPublish,
    allowed,
    reason: !modeValid
      ? 'invalid_publish_mode_fail_closed'
      : mode !== 'public'
        ? 'draft_or_nonpublic_mode'
        : !autoPublish
          ? 'auto_publish_disabled'
          : 'owner_approval_required_separate_release_flow',
  };
}

export function getOwnerUploadPolicy(env = process.env, requestedPrivacy = '') {
  const mode = String(env.PUBLISH_MODE || 'draft').trim().toLowerCase();
  const autoPublish = String(env.AUTO_PUBLISH || 'false').trim().toLowerCase() === 'true';
  const privacy = String(requestedPrivacy || '').trim().toLowerCase();
  if (!VALID_MODES.has(mode)) return { allowed: false, reason: 'invalid_publish_mode_fail_closed', mode: 'draft', privacy };
  if (mode === 'draft') return { allowed: false, reason: 'publishing_freeze_draft_mode', mode, privacy };
  if (autoPublish) return { allowed: false, reason: 'auto_publish_must_remain_off', mode, privacy };
  if (mode === 'public' || privacy === 'public') return { allowed: false, reason: 'public_release_requires_separate_approval_flow', mode, privacy };
  if (!['private', 'unlisted'].includes(mode)) return { allowed: false, reason: 'owner_upload_mode_must_be_private_or_unlisted', mode, privacy };
  if (privacy !== mode) return { allowed: false, reason: 'requested_privacy_must_match_publish_mode', mode, privacy };
  return { allowed: true, reason: 'owner_approved_private_or_unlisted_upload', mode, privacy };
}
