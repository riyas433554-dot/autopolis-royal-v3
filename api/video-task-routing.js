const VIDEO_TYPES = new Set(['video', 'reel', 'anime', 'movie']);

export function resolveVideoTaskInputs(task, request = {}) {
  const isVideo = VIDEO_TYPES.has(String(task?.deliverable_type || '').trim().toLowerCase());
  const youtubeAccountId = String(request?.youtube_account_id || task?.youtube_account_id || '').trim();
  const referenceUrl = String(request?.reference_url || task?.reference_url || '').trim();
  return {
    youtube_account_id: youtubeAccountId,
    reference_url: referenceUrl,
    ready: !isVideo || Boolean(youtubeAccountId && referenceUrl),
  };
}
