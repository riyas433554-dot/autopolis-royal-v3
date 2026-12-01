import { validateCompanyMediaObjectPath, validateCompanyMediaUpload } from './company-media-core.js';
const ACTIONS = {
  godot_validate: 'godot',
  godot_test: 'godot',
  godot_export: 'godot',
  blender_validate: 'blender',
  blender_render: 'blender',
  blender_export: 'blender',
  ffmpeg_probe: 'ffmpeg',
  ffmpeg_transcode: 'ffmpeg',
  vfx_composite: 'vfx',
  cgi_render: 'cgi',
  sfx_generate: 'audio',
  voice_synthesize: 'voice',
  genjutsu_recast: 'genjutsu',
};

const MAX_REQUEST_CHARS = 8000;
const MAX_PATHS = 30;

function isSafeRelativePath(path) {
  if (typeof path !== 'string' || !path.trim() || path.length > 240 || path.includes(String.fromCharCode(0)) ||
      path.startsWith('/') || path.startsWith('\\\\') || path.startsWith('\\') ||
      /^[a-zA-Z]:/.test(path)) return false;
  return path.split(/[\\\\/]/).every(segment => segment && segment !== '.' && segment !== '..');
}

const MAX_BUNDLE_FILES = 100;
const MAX_BUNDLE_BYTES = 5 * 1024 * 1024;
const MAX_BUNDLE_FILE_BYTES = 100000;
const COMPANY_MEDIA_BUCKET = 'autopolis-company-media';
const SIGNED_MEDIA_URL_TTL_SECONDS = 1800;

export function sanitizeMediaArtifactBundle(files = []) {
  if (!Array.isArray(files) || files.length > MAX_BUNDLE_FILES) {
    throw new Error('Media source bundle must contain at most 100 files');
  }
  let totalBytes = 0;
  const result = files.map(file => {
    const path = file?.path;
    const content = file?.content;
    if (!isSafeRelativePath(path) || typeof content !== 'string' ||
        content.includes(String.fromCharCode(0))) {
      throw new Error('Media source bundle contains an unsafe path or non-text file');
    }
    const segments = path.split(/[\\\\/]/);
    if (segments.some(segment => ['.git','node_modules','secrets','credentials'].includes(segment.toLowerCase()) ||
        segment.toLowerCase().startsWith('.env') ||
        /\.(pem|key|p12|pfx|secret|token)$/i.test(segment))) {
      throw new Error('Media source bundle contains a reserved file');
    }
    const bytes = Buffer.byteLength(content, 'utf8');
    if (bytes > MAX_BUNDLE_FILE_BYTES) throw new Error('Media source file exceeds 100 KB');
    totalBytes += bytes;
    if (totalBytes > MAX_BUNDLE_BYTES) throw new Error('Media source bundle exceeds 5 MB');
    return { path, content };
  });
  return result;
}

function requiredEnv(env) {
  const base = String(env.MEDIA_TOOL_WORKER_URL || '').trim();
  const token = String(env.MEDIA_TOOL_WORKER_TOKEN || '').trim();
  if (!base || !token) return { configured: false, missing: [
    ...(!base ? ['MEDIA_TOOL_WORKER_URL'] : []),
    ...(!token ? ['MEDIA_TOOL_WORKER_TOKEN'] : []),
  ] };
  let url;
  try { url = new URL(base); } catch { throw new Error('MEDIA_TOOL_WORKER_URL must be a valid URL'); }
  const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !localHttp) throw new Error('MEDIA_TOOL_WORKER_URL must use HTTPS');
  url.pathname = url.pathname.replace(/\/$/, '');
  url.search = '';
  url.hash = '';
  return { configured: true, baseUrl: url.toString().replace(/\/$/, ''), token };
}

async function workerRequest(url, token, fetchImpl, method = 'GET', body) {
  const response = await fetchImpl(url, {
    method,
    headers: {
      authorization: 'Bearer ' + token,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error('Media tool worker HTTP ' + response.status + ': ' +
    String(payload.error || payload.message || 'request failed').slice(0, 250));
  return payload;
}

export async function listCompanyMediaFiles({ task, profile, storageClient } = {}) {
  if (profile?.lifecycle_status !== 'company' || !Number.isInteger(Number(profile.company_id)) ||
      Number(task?.company_id) !== Number(profile.company_id)) {
    throw new Error('Media listing is restricted to the assigned company task');
  }
  if (!storageClient || typeof storageClient.storage?.from !== 'function') {
    throw new Error('Private company media storage client is unavailable');
  }
  const storage = storageClient.storage.from(COMPANY_MEDIA_BUCKET);
  const root = 'company/' + Number(profile.company_id) + '/tasks/' + Number(task.id);
  const { data: folders, error: folderError } = await storage.list(root, { limit: 100 });
  if (folderError) throw new Error('Could not list task media folders: ' + String(folderError.message || folderError).slice(0, 200));
  const files = [];
  for (const folder of (folders || []).filter(item => !item.id && /^[0-9a-f-]{36}$/i.test(item.name))) {
    const folderPath = root + '/' + folder.name;
    const { data: objects, error } = await storage.list(folderPath, { limit: 100 });
    if (error) throw new Error('Could not list staged media files: ' + String(error.message || error).slice(0, 200));
    for (const object of (objects || []).filter(item => item.id)) {
      const path = folderPath + '/' + object.name;
      try {
        validateCompanyMediaObjectPath(path, Number(profile.company_id), Number(task.id));
        validateCompanyMediaUpload({ task_id: task.id, company_id: profile.company_id, filename: object.name,
          content_type: String(object.metadata?.mimetype || ''), size_bytes: Number(object.metadata?.size || 0) });
        files.push({
          path,
          filename: object.name,
          size_bytes: Number(object.metadata?.size || 0),
          content_type: String(object.metadata?.mimetype || ''),
        });
      } catch {
        // Ignore unrelated or invalid objects; never surface them to the task agent.
      }
      if (files.length >= 30) return files;
    }
  }
  return files;
}

export async function resolveCompanyMediaInputs({ task, profile, inputPaths = [], storageClient, env = process.env } = {}) {
  if (profile?.lifecycle_status !== 'company' || !Number.isInteger(Number(profile.company_id)) ||
      Number(task?.company_id) !== Number(profile.company_id)) {
    throw new Error('Media inputs are restricted to the assigned company task');
  }
  if (!storageClient || typeof storageClient.storage?.from !== 'function') {
    throw new Error('Private company media storage client is unavailable');
  }
  const validated = validateMediaToolRequest({
    action: 'genjutsu_recast', request: 'Resolve private staged media inputs', input_paths: inputPaths,
  });
  const storage = storageClient.storage.from(COMPANY_MEDIA_BUCKET);
  const baseUrl = String(env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  let storageOrigin;
  try { storageOrigin = new URL(baseUrl).origin; } catch { throw new Error('Supabase storage base URL is not configured'); }
  const mediaInputs = [];
  for (const path of validated.input_paths) {
    validateCompanyMediaObjectPath(path, Number(profile.company_id), Number(task.id));
    const slash = path.lastIndexOf('/');
    const folder = path.slice(0, slash);
    const filename = path.slice(slash + 1);
    const { data: objects, error: listError } = await storage.list(folder, { search: filename, limit: 100 });
    if (listError) throw new Error('Could not verify staged media object: ' + String(listError.message || listError).slice(0, 200));
    const storedObject = Array.isArray(objects) ? objects.find(object => object.name === filename && object.id) : null;
    if (!storedObject) throw new Error('Staged media file does not exist in this task workspace: ' + filename);
    validateCompanyMediaUpload({ task_id: task.id, company_id: profile.company_id, filename,
      content_type: String(storedObject.metadata?.mimetype || ''), size_bytes: Number(storedObject.metadata?.size || 0) });
    const { data, error } = await storage.createSignedUrl(path, SIGNED_MEDIA_URL_TTL_SECONDS);
    if (error || !data?.signedUrl) throw new Error('Could not create private media download URL');
    let signedUrl;
    try {
      signedUrl = new URL(data.signedUrl, storageOrigin);
      if (signedUrl.protocol !== 'https:' || signedUrl.origin !== storageOrigin) {
        throw new Error('Unexpected signed media URL origin');
      }
    } catch {
      throw new Error('Supabase returned an invalid private media URL');
    }
    mediaInputs.push({
      path,
      signed_url: signedUrl.toString(),
      expires_in_seconds: SIGNED_MEDIA_URL_TTL_SECONDS,
    });
  }
  return mediaInputs;
}

export function listMediaToolActions() {
  return Object.keys(ACTIONS);
}

export function validateMediaToolRequest(args = {}) {
  const action = String(args.action || '').trim();
  if (!Object.hasOwn(ACTIONS, action)) throw new Error('Unsupported media tool action');
  const request = typeof args.request === 'string' ? args.request.trim() : '';
  if (!request || request.length > MAX_REQUEST_CHARS) {
    throw new Error('request must contain 1–8000 characters');
  }
  const paths = args.input_paths === undefined ? [] : args.input_paths;
  if (!Array.isArray(paths) || paths.length > MAX_PATHS || paths.some(path => !isSafeRelativePath(path))) {
    throw new Error('input_paths must contain at most 30 safe relative paths');
  }
  if (action === 'genjutsu_recast') {
    if (paths.length < 2 || paths.length > 6) {
      throw new Error('genjutsu_recast requires one driving video and 1–5 character reference images');
    }
    const videoExtensions = new Set(['.mp4', '.mov', '.webm']);
    const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp']);
    const extension = path => {
      const name = path.split(/[\\\\/]/).pop().toLowerCase();
      const dot = name.lastIndexOf('.');
      return dot >= 0 ? name.slice(dot) : '';
    };
    if (!videoExtensions.has(extension(paths[0])) ||
        paths.slice(1).some(path => !imageExtensions.has(extension(path)))) {
      throw new Error('genjutsu_recast input_paths must start with MP4/MOV/WebM video followed by PNG/JPEG/WebP reference images');
    }
  }
  const projectPath = args.project_path === undefined ? '' : String(args.project_path);
  if (projectPath && !isSafeRelativePath(projectPath)) {
    throw new Error('project_path must be a safe relative path');
  }
  return { action, feature: ACTIONS[action], request, input_paths: paths, project_path: projectPath };
}

export async function getMediaToolchainStatus({ env = process.env, fetchImpl = fetch } = {}) {
  const config = requiredEnv(env);
  if (!config.configured) return { status: 'not_configured', missing: config.missing, features: [] };
  try {
    const payload = await workerRequest(config.baseUrl + '/v1/capabilities', config.token, fetchImpl);
    const features = Array.isArray(payload.features) ? payload.features.filter(value => typeof value === 'string') : [];
    return {
      status: 'online',
      worker: String(payload.worker || 'media-tool-worker').slice(0, 80),
      features,
      versions: payload.versions && typeof payload.versions === 'object' ? payload.versions : {},
      supported_actions: listMediaToolActions().filter(action => features.includes(ACTIONS[action])),
    };
  } catch (error) {
    return { status: 'unavailable', error: String(error?.message || error).slice(0, 300), features: [] };
  }
}

export async function dispatchMediaToolJob({ task, profile, args, files = [], mediaInputs = [], env = process.env, fetchImpl = fetch }) {
  if (profile?.lifecycle_status !== 'company' || !Number.isInteger(Number(profile.company_id)) ||
      Number(task?.company_id) !== Number(profile.company_id)) {
    throw new Error('Media tool jobs are restricted to company agents on their assigned company task');
  }
  const validated = validateMediaToolRequest(args);
  const sourceFiles = sanitizeMediaArtifactBundle(files);
  if (!sourceFiles.length && validated.action !== 'genjutsu_recast') throw new Error('No private source files found for this company task');
  if (validated.action === 'genjutsu_recast') {
    if (!Array.isArray(mediaInputs) || mediaInputs.length !== validated.input_paths.length) {
      throw new Error('Genjutsu requires private signed URLs for every staged media input');
    }
    let supabaseOrigin;
    try { supabaseOrigin = new URL(String(env.NEXT_PUBLIC_SUPABASE_URL || '')).origin; }
    catch { throw new Error('Supabase URL is required to validate private Genjutsu media URLs'); }
    for (let index = 0; index < mediaInputs.length; index++) {
      const input = mediaInputs[index];
      if (input?.path !== validated.input_paths[index] || typeof input.signed_url !== 'string') {
        throw new Error('Genjutsu media input mapping mismatch');
      }
      let url;
      try { url = new URL(input.signed_url); } catch { throw new Error('Invalid signed media URL'); }
      if (url.protocol !== 'https:' || url.origin !== supabaseOrigin) throw new Error('Signed media URL must use the configured Supabase HTTPS origin');
    }
  }
  const config = requiredEnv(env);
  if (!config.configured) throw new Error('Media tool worker is not configured: ' + config.missing.join(', '));
  const capabilities = await workerRequest(config.baseUrl + '/v1/capabilities', config.token, fetchImpl);
  const features = Array.isArray(capabilities.features) ? capabilities.features : [];
  if (!features.includes(validated.feature)) {
    throw new Error('Media tool worker does not advertise required feature: ' + validated.feature);
  }
  const payload = await workerRequest(config.baseUrl + '/v1/jobs', config.token, fetchImpl, 'POST', {
    task_id: Number(task.id),
    company_id: Number(profile.company_id),
    action: validated.action,
    request: validated.request,
    project_path: validated.project_path,
    input_paths: validated.input_paths,
    ...(validated.action === 'genjutsu_recast' ? { media_inputs: mediaInputs } : {}),
    files: sourceFiles,
  });
  if (!payload.job_id || typeof payload.job_id !== 'string') throw new Error('Media tool worker returned no job_id');
  return {
    ok: true,
    job_id: payload.job_id.slice(0, 160),
    status: String(payload.status || 'queued').slice(0, 40),
    feature: validated.feature,
    note: 'Job was submitted to the configured worker. This response is not proof of a successful render/build; verify the worker result and output artifact.',
  };
}

export async function getMediaToolJobStatus({ task, profile, jobId, env = process.env, fetchImpl = fetch }) {
  if (profile?.lifecycle_status !== 'company' || !Number.isInteger(Number(profile.company_id)) ||
      Number(task?.company_id) !== Number(profile.company_id)) {
    throw new Error('Media job status is restricted to the assigned company task');
  }
  const id = String(jobId || '').trim();
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) throw new Error('Invalid media job_id');
  const config = requiredEnv(env);
  if (!config.configured) throw new Error('Media tool worker is not configured: ' + config.missing.join(', '));
  const payload = await workerRequest(config.baseUrl + '/v1/jobs/' + encodeURIComponent(id), config.token, fetchImpl);
  if (Number(payload.task_id) !== Number(task.id) || Number(payload.company_id) !== Number(profile.company_id)) {
    throw new Error('Media worker job ownership mismatch');
  }
  const status = String(payload.status || 'unknown').slice(0, 40);
  const result = payload.result && typeof payload.result === 'object' ? payload.result : null;
  const artifacts = Array.isArray(payload.artifacts) ? payload.artifacts.slice(0, 30) : [];
  const receipt = payload.receipt && typeof payload.receipt === 'object' ? payload.receipt : null;
  if (status === 'succeeded' && payload.action === 'genjutsu_recast') {
    const hash = String(receipt?.sha256 || '');
    const verifiedArtifact = artifacts.some(artifact =>
      artifact && typeof artifact.path === 'string' && typeof artifact.url === 'string' &&
      artifact.url.startsWith('https://') && artifact.sha256 === hash &&
      Number(artifact.size_bytes) === Number(receipt?.size_bytes));
    if (receipt?.verified !== true || !/^[a-f0-9]{64}$/.test(hash) || !verifiedArtifact) {
      throw new Error('Genjutsu worker reported success without a verified private output artifact receipt');
    }
  }
  return { ok: true, job_id: id, status, result, artifacts, receipt };
}
