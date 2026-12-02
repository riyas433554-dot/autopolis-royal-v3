import { normalizePreviewUrl } from './media-acceptance.js';

const DEFAULT_PREVIEW_HOSTS = [
  'autopolis-royal-v3.onrender.com',
  'autopolis-video-worker.onrender.com',
  'autopolis-voice-studio.onrender.com',
  'ndktfnkwghcvqpunsary.supabase.co',
];

function previewHostAllowlist(env = process.env) {
  const hosts = new Set(DEFAULT_PREVIEW_HOSTS);
  for (const item of String(env.AUTOPOLIS_PREVIEW_HOSTS || '').split(',')) {
    const host = item.trim().toLowerCase();
    if (host) hosts.add(host);
  }
  for (const item of String(env.AUTOPOLIS_MEDIA_HOSTS || '').split(',')) {
    const host = item.trim().toLowerCase();
    if (host) hosts.add(host);
  }
  if (env.NEXT_PUBLIC_SUPABASE_URL) {
    try { hosts.add(new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname.toLowerCase()); } catch {}
  }
  return hosts;
}

function contentTypeMatches(kind, contentType) {
  const type = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (kind === 'audio') return type.startsWith('audio/');
  if (kind === 'image') return type.startsWith('image/');
  if (kind === 'video') return type.startsWith('video/');
  if (kind === 'playable' || kind === 'interactive') {
    return type === 'text/html' || type === 'application/xhtml+xml';
  }
  return false;
}

export async function verifyPreviewUrl(value, kind, env = process.env, fetchImpl = fetch) {
  const url = normalizePreviewUrl(value);
  if (!url) throw new Error('Preview URL must be public credential-free HTTPS');
  const parsed = new URL(url);
  if (!previewHostAllowlist(env).has(parsed.hostname.toLowerCase())) {
    throw new Error('Preview host is not on the preview host allowlist');
  }
  const response = await fetchImpl(url, {
    method: 'HEAD',
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
  });
  if (response.status >= 300 && response.status < 400) {
    throw new Error('Preview redirects are not accepted; use the final public URL');
  }
  if (!response.ok) throw new Error('Preview URL returned HTTP ' + response.status);
  const contentType = response.headers?.get('content-type') || '';
  if (!contentTypeMatches(String(kind || '').toLowerCase(), contentType)) {
    throw new Error('Preview content type does not match the requested preview kind');
  }
  return url;
}
