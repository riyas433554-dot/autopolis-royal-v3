const VIDEO_TYPES = new Set(['video', 'reel', 'anime', 'movie']);
const PREVIEW_TYPES = new Set(['game', 'audio', 'blender', 'vfx', 'cgi', '3d']);
const PREVIEW_KIND_BY_TYPE = Object.freeze({
  game: new Set(['playable', 'interactive']),
  audio: new Set(['audio']),
  blender: new Set(['image', 'video', 'interactive']),
  vfx: new Set(['image', 'video', 'interactive']),
  cgi: new Set(['image', 'video', 'interactive']),
  '3d': new Set(['image', 'video', 'interactive']),
});

export function normalizePreviewUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    const host = url.hostname.toLowerCase();
    const privateHost = host === 'localhost' || host.endsWith('.localhost') ||
      host === '127.0.0.1' || host === '::1' || /^10\./.test(host) ||
      /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === '0.0.0.0' || host.endsWith('.local');
    if (url.protocol !== 'https:' || url.username || url.password || privateHost) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function taskMediaText(task = {}) {
  return String(task.title || '') + '\n' + String(task.description || '');
}

export function requiresPreviewReview(task = {}) {
  const type = String(task.deliverable_type || '').trim().toLowerCase();
  if (VIDEO_TYPES.has(type) || PREVIEW_TYPES.has(type)) return true;
  return /\b(blender|vfx|cgi|3d scene|3d render|visual effects|audio|voiceover|voice-over|sound effects|sfx|game preview|gameplay|game build|playable game)\b/i.test(taskMediaText(task));
}

export function allowedPreviewKinds(task = {}) {
  const type = String(task.deliverable_type || '').trim().toLowerCase();
  const text = taskMediaText(task);
  if (type === 'audio' || /\b(audio|voiceover|voice-over|sound effects|sfx)\b/i.test(text)) return new Set(['audio']);
  if (type === 'game' || /\b(game preview|gameplay|game build|playable game)\b/i.test(text)) return new Set(['playable', 'interactive']);
  if (type === 'blender' || type === 'vfx' || type === 'cgi' || type === '3d' ||
      /\b(blender|vfx|cgi|3d scene|3d render|visual effects)\b/i.test(text)) return new Set(['image', 'video', 'interactive']);
  return new Set(['image', 'video', 'interactive']);
}

export function extractPreviewEvidence(result) {
  const match = /AUTOPOLIS_PREVIEW:(playable|interactive|audio|image|video)\|(https:\/\/[^\s<>]+)/i.exec(String(result || ''));
  if (!match) return null;
  const url = normalizePreviewUrl(match[2].replace(/[),.;]+$/, ''));
  if (!url) return null;
  return { preview_url: url, preview_kind: match[1].toLowerCase() };
}

export function canPassMediaTask(task = {}, renderJob = null) {
  const type = String(task.deliverable_type || '').trim().toLowerCase();
  if (VIDEO_TYPES.has(type)) {
    if (task.status !== 'awaiting_review') return { allowed: false, reason: 'Video must be in preview review after public release.' };
    const url = normalizePreviewUrl(renderJob?.provider_url);
    if (renderJob?.status !== 'published' || !url ||
        !String(renderJob.provider_video_id || '').trim() ||
        !String(renderJob.published_at || '').trim()) {
      return { allowed: false, reason: 'Video can pass only after public YouTube publication is confirmed.' };
    }
    return { allowed: true, preview_url: url, preview_kind: 'video' };
  }
  if (!requiresPreviewReview(task)) return { allowed: true };
  if (task.status !== 'awaiting_review') return { allowed: false, reason: 'Media task must be awaiting owner preview review before it can pass.' };
  const evidence = extractPreviewEvidence(task.result);
  if (!evidence) return { allowed: false, reason: 'A visible playable/rendered/audio preview is required; report or source code alone is not acceptable.' };
  const allowedKinds = PREVIEW_KIND_BY_TYPE[type] || allowedPreviewKinds(task);
  if (!allowedKinds.has(evidence.preview_kind)) {
    return { allowed: false, reason: 'Preview type does not match the deliverable; submit the required playable/audio/visual preview.' };
  }
  return { allowed: true, ...evidence };
}
