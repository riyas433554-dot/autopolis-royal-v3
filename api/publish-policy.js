const VALID_MODES = new Set(['draft', 'private', 'unlisted', 'public']);

export function getPublishPolicy(env = process.env) {
  const mode = String(env.PUBLISH_MODE || 'draft').trim().toLowerCase();
  const autoPublish = String(env.AUTO_PUBLISH || 'false').trim().toLowerCase() === 'true';
  const modeValid = VALID_MODES.has(mode);
  const allowed = modeValid && mode === 'public' && autoPublish;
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
          : 'public_mode_enabled',
  };
}
