import { createHash } from 'node:crypto';

const VIDEO_TYPES = new Set(['video', 'reel', 'anime', 'movie']);

export function extractVideoNarration(result) {
  const text = typeof result === 'string' ? result.trim() : '';
  if (!text) return '';
  const heading = /^#{1,6}\s*(?:\[[^\]]+\]\s*)?(?:voiceover|voice-over|narration)\s+script\b[^\n]*$/im.exec(text);
  if (!heading) return text;

  const start = heading.index + heading[0].length;
  const remainder = text.slice(start);
  const nextHeading = /^#{1,6}\s+[^\n]+$/m.exec(remainder);
  const section = nextHeading ? remainder.slice(0, nextHeading.index) : remainder;
  const spokenLines = [];
  let pendingTimedLine = false;
  const cleanSpokenLine = value => value
    .replace(/^\s*>\s?/, '')
    .replace(/\*\*/g, '')
    .replaceAll(String.fromCharCode(96), '')
    .replace(/^\s*(?:hook|opening|closing|voiceover|vo)\s*:\s*/i, '')
    .trim();

  for (const line of section.split(/\r?\n/)) {
    if (line.trim().startsWith('|')) {
      const cells = line.split('|').slice(1, -1).map(cell => cell.trim());
      if (cells.length < 2 || !/^\d{1,2}:\d{2}/.test(cells[0])) continue;
      const spoken = cleanSpokenLine(cells[1]);
      if (spoken) spokenLines.push(spoken);
      continue;
    }

    const timed = line.match(/^\s*\*{0,2}\s*(?:(?:scene|shot)\s+\d+\s*)?(?:\(\s*)?\[?(\d{1,2}:\d{2}(?:\s*[–—-]\s*\d{1,2}:\d{2})?)\]?\s*\)?\s*\*{0,2}\s*(.*?)\s*\*{0,2}\s*$/i);
    if (timed) {
      const inlineSpoken = cleanSpokenLine(timed[2]);
      const isSectionLabel = /^(?:hook|opening|context|mechanism|render(?:\s+and\s+publish)?|close|closing)\b/i.test(inlineSpoken);
      if (inlineSpoken && !isSectionLabel) spokenLines.push(inlineSpoken);
      pendingTimedLine = !inlineSpoken || isSectionLabel;
      continue;
    }

    if (!pendingTimedLine || !line.trim() || /^\s*[-—]{3,}\s*$/.test(line)) continue;
    pendingTimedLine = false;
    const spoken = cleanSpokenLine(line);
    if (spoken && !/^\[(?:music|sfx|visual|end card)\b/i.test(spoken)) spokenLines.push(spoken);
  }

  if (!spokenLines.length) {
    throw new Error('Could not extract spoken lines from the markdown voiceover script');
  }
  return spokenLines.join('\n');
}

export function extractYoutubeTitle(result, fallback = '') {
  const text = typeof result === 'string' ? result : '';
  const heading = /^#{1,6}\s*(?:\[[^\]]+\]\s*)?(?:youtube\s+)?title\b[^\n]*$/im.exec(text);
  if (!heading) return String(fallback || '').trim().slice(0, 100);
  const remainder = text.slice(heading.index + heading[0].length);
  const nextHeading = /^#{1,6}\s+[^\n]+$/m.exec(remainder);
  let section = (nextHeading ? remainder.slice(0, nextHeading.index) : remainder).trim();
  const separated = section.split(/\r?\n\s*---+\s*\r?\n/);
  if (separated.length >= 3) section = separated[1].trim();
  const title = section
    .split(/\r?\n/)
    .map(line => line.replace(/^\s*[-*]\s*/, '').replace(/\*\*/g, '').trim())
    .find(Boolean);
  return String(title || fallback || '').trim().slice(0, 100);
}

export function extractYoutubeDescription(result, fallback = '') {
  const text = typeof result === 'string' ? result : '';
  const heading = /^#{1,6}\s*(?:\[[^\]]+\]\s*)?(?:youtube\s+)?description\b[^\n]*$/im.exec(text);
  if (!heading) return String(fallback || '').trim().slice(0, 5000);
  const remainder = text.slice(heading.index + heading[0].length);
  const nextHeading = /^#{1,6}\s+[^\n]+$/m.exec(remainder);
  let section = (nextHeading ? remainder.slice(0, nextHeading.index) : remainder).trim();
  const separated = section.split(/\r?\n\s*---+\s*\r?\n/);
  if (separated.length >= 3) section = separated[1].trim();
  section = section.replace(/^```[^\n]*\n/, '').replace(/\n```\s*$/, '').trim();
  return (section || String(fallback || '').trim()).slice(0, 5000);
}

export function validateVideoDuration(taskDescription, qcReport) {
  const description = String(taskDescription || '');
  if (!/45\s*(?:–|-|to)\s*60\s*(?:seconds?|secs?|s)?/i.test(description)) return null;
  const duration = Number(qcReport?.duration_seconds);
  if (!Number.isFinite(duration)) return 'QC failed: duration_seconds is required for a 45–60 second video';
  if (duration < 45 || duration > 60) {
    return 'QC failed: video duration must be 45–60 seconds; got ' + duration.toFixed(2) + ' seconds';
  }
  return null;
}

export function normalizeReferenceUrl(value) {
  if (value == null || String(value).trim() === '') return null;
  let url;
  try { url = new URL(String(value).trim()); } catch { throw new Error('reference_url must be a valid HTTPS URL'); }
  const host = url.hostname.toLowerCase();
  const privateHost = host === 'localhost' || host.endsWith('.localhost') ||
    host === '127.0.0.1' || host === '::1' || /^10\./.test(host) ||
    /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === '0.0.0.0' || host.endsWith('.local');
  if (url.protocol !== 'https:' || url.username || url.password || privateHost) {
    throw new Error('reference_url must be a public, credential-free HTTPS URL');
  }
  return url.toString();
}

export function extractJsonMarker(result, marker) {
  const text = typeof result === 'string' ? result : '';
  const pattern = new RegExp('^\\s*' + marker + '\\s*[:=]\\s*', 'im');
  const match = pattern.exec(text);
  if (!match) return null;
  const start = text.indexOf('{', match.index + match[0].length);
  if (start < 0) throw new Error(marker + ' must be followed by a JSON object');
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth++;
    else if (char === '}') {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)); }
        catch (error) { throw new Error(marker + ' contains invalid JSON: ' + error.message); }
      }
    }
  }
  throw new Error(marker + ' JSON object is incomplete');
}

export function buildVideoRenderPayload({ task, result, callbackUrl, profile }) {
  const taskId = Number(task?.id);
  if (!Number.isInteger(taskId) || taskId <= 0) throw new Error('A valid task id is required');
  const type = String(task?.deliverable_type || '').trim().toLowerCase();
  if (!VIDEO_TYPES.has(type)) throw new Error('Task must be a video deliverable');
  const title = extractYoutubeTitle(result, task?.title);
  const script = extractVideoNarration(result);
  if (!title) throw new Error('Video title is required');
  if (!script) throw new Error('Video script is required');
  const recipe = extractJsonMarker(result, 'AUTOPOLIS_CONTENT_RECIPE_JSON');
  const compliance = extractJsonMarker(result, 'AUTOPOLIS_CONTENT_COMPLIANCE_JSON');
  const metadata = extractJsonMarker(result, 'AUTOPOLIS_CONTENT_METADATA_JSON');
  const visualReview = extractJsonMarker(result, 'AUTOPOLIS_CONTENT_VISUAL_REVIEW_JSON');
  const selectedProfile = String(recipe?.profile || profile || 'cinematic').slice(0, 40);
  const payload = {
    task_id: taskId,
    title: title.slice(0, 100),
    description: extractYoutubeDescription(result, task?.description),
    deliverable_type: type,
    script,
    profile: selectedProfile,
  };
  if (recipe) payload.content_recipe = recipe;
  if (compliance) payload.content_compliance = compliance;
  if (metadata) payload.content_metadata = metadata;
  if (visualReview) payload.content_visual_review = visualReview;
  const referenceUrl = normalizeReferenceUrl(task?.reference_url);
  if (referenceUrl) payload.reference_url = referenceUrl;
  if (callbackUrl) {
    const callback = new URL(callbackUrl);
    if (callback.protocol !== 'https:') throw new Error('Renderer callback URL must use HTTPS');
    payload.callback_url = callback.toString();
  }
  return payload;
}

export async function dispatchVideoRender({
  task,
  result,
  callbackUrl,
  profile,
  env = process.env,
  fetchImpl = fetch,
}) {
  const base = String(env.VIDEO_RENDERER_URL || '').trim();
  const token = String(env.VIDEO_RENDERER_TOKEN || '').trim();
  if (!base || !token) throw new Error('VIDEO_RENDERER_URL and VIDEO_RENDERER_TOKEN are required');
  let endpoint;
  try {
    endpoint = new URL(base);
  } catch {
    throw new Error('VIDEO_RENDERER_URL must be a valid URL');
  }
  const localHttp = endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(endpoint.hostname);
  if (endpoint.protocol !== 'https:' && !localHttp) throw new Error('VIDEO_RENDERER_URL must use HTTPS');
  endpoint.pathname = endpoint.pathname.replace(/\/$/, '') + '/v1/jobs';
  endpoint.search = '';
  endpoint.hash = '';

  const payload = buildVideoRenderPayload({ task, result, callbackUrl, profile: profile || env.VIDEO_RENDER_PROFILE });
  const response = await fetchImpl(endpoint.toString(), {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': 'application/json',
      'idempotency-key': 'autopolis-task-' + payload.task_id + '-' + createHash('sha256').update(payload.script + '\\n' + (payload.reference_url || '') + '\\n' + JSON.stringify(payload.content_recipe || {})).digest('hex').slice(0, 16),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.job_id) {
    throw new Error('Video renderer rejected job (HTTP ' + response.status + '): ' +
      String(body.error || body.message || 'missing job_id').slice(0, 300));
  }
  return {
    job_id: String(body.job_id).slice(0, 160),
    status: String(body.status || 'queued').slice(0, 40),
    provider: String(body.provider || 'external').slice(0, 80),
  };
}
