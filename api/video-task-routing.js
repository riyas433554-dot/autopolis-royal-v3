const VIDEO_TYPES = new Set(['video', 'reel', 'anime', 'movie']);
const REFERENCE_REQUIRED = /\breference[-\s]matched\b|\bowner[-\s]supplied direct public https mp4 reference\b/i;

export function resolveVideoTaskInputs(task, request = {}) {
  const isVideo = VIDEO_TYPES.has(String(task?.deliverable_type || '').trim().toLowerCase());
  const youtubeAccountId = String(request?.youtube_account_id || task?.youtube_account_id || '').trim();
  const referenceUrl = String(request?.reference_url || task?.reference_url || '').trim();
  const taskText = String(task?.title || '') + '\n' + String(task?.description || '');
  const referenceRequired = isVideo && REFERENCE_REQUIRED.test(taskText);
  const privateRenderOnly = isVideo && !youtubeAccountId && /\\bprivate render\\b/i.test(taskText);
  return {
    youtube_account_id: youtubeAccountId,
    reference_url: referenceUrl,
    private_render_only: privateRenderOnly,
    ready: !isVideo || privateRenderOnly || Boolean(youtubeAccountId && (!referenceRequired || referenceUrl)),
  };
}
