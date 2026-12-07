const VIDEO_TYPES = new Set(['video', 'reel', 'anime', 'movie']);
const REFERENCE_REQUIRED = /\breference[-\s]matched\b|\bowner[-\s]supplied direct public https mp4 reference\b/i;

export function resolveVideoTaskInputs(task, request = {}) {
  const isVideo = VIDEO_TYPES.has(String(task?.deliverable_type || '').trim().toLowerCase());
  const youtubeAccountId = String(request?.youtube_account_id || task?.youtube_account_id || '').trim();
  const referenceUrl = String(request?.reference_url || task?.reference_url || '').trim();
  const taskText = String(task?.title || '') + '\n' + String(task?.description || '');
  const referenceRequired = isVideo && REFERENCE_REQUIRED.test(taskText);
  const privateRenderOnly = isVideo && !youtubeAccountId && /\bprivate render\b/i.test(taskText);
  return {
    youtube_account_id: youtubeAccountId,
    reference_url: referenceUrl,
    private_render_only: privateRenderOnly,
    ready: !isVideo || privateRenderOnly || Boolean(youtubeAccountId && (!referenceRequired || referenceUrl)),
  };
}


const VIDEO_PIPELINES = Object.freeze({
  anime: { pipeline: 'anime', engine: 'colab-manual-gpu-wan21', recipe: 'wan21-colab-manual', fallback_engine: 'wan-zerogpu' },
  cinematic: { pipeline: 'cinematic', engine: 'configured-free-video-provider', recipe: 'cinematic-free-provider' },
  '3d': { pipeline: '3d', engine: 'blender', recipe: 'piper-blender-3d' },
  explainer: { pipeline: 'explainer', engine: 'ffmpeg-motion-graphics', recipe: 'explainer-motion-graphics' },
  'talking-head': { pipeline: 'talking-head', engine: 'liveportrait-not-yet-integrated', recipe: 'talking-head-liveportrait' },
  'motion-graphics': { pipeline: 'motion-graphics', engine: 'ffmpeg-motion-graphics', recipe: 'motion-graphics-ffmpeg' },
  editing: { pipeline: 'editing', engine: 'ffmpeg-editor', recipe: 'ffmpeg-trim-concat-subtitles-audio' },
});

function normalizedText(task) {
  return [task?.title, task?.description, task?.style, task?.video_style]
    .filter(value => typeof value === 'string')
    .join(' ')
    .toLowerCase();
}

export function resolveVideoPipeline(task = {}) {
  const explicit = String(task.video_pipeline || task.video_style || '').trim().toLowerCase();
  const text = normalizedText(task);
  const type = String(task.deliverable_type || '').trim().toLowerCase();
  let selected = VIDEO_PIPELINES[explicit] || null;

  if (!selected) {
    if (type === 'anime' || /\banime\b|\bmanga\b/.test(text)) selected = VIDEO_PIPELINES.anime;
    else if (type === '3d' || type === 'blender' || type === 'cgi' ||
      /\bblender\b|\b3d\b|\bcgi\b|\bproduct turntable\b/.test(text)) selected = VIDEO_PIPELINES['3d'];
    else if (/\btalking[ -]?head\b|\blip[ -]?sync\b|\bvirtual presenter\b/.test(text)) selected = VIDEO_PIPELINES['talking-head'];
    else if (/\bexplainer\b|\beducational animation\b|\bdiagram(s)?\b/.test(text)) selected = VIDEO_PIPELINES.explainer;
    else if (/\bmotion graphics?\b|\bkinetic typography\b/.test(text)) selected = VIDEO_PIPELINES['motion-graphics'];
    else if (/\bedit(ing|orial)\b|\bassemble existing clips\b/.test(text)) selected = VIDEO_PIPELINES.editing;
    else selected = VIDEO_PIPELINES.cinematic;
  }

  return {
    ...selected,
    provider_policy: 'free_self_hosted_only',
    allow_paid_providers: false,
    requires_engine_capability: selected.engine,
  };
}
