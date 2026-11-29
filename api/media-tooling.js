import { normalizeArtifactPath, validateArtifactContent } from './artifact-utils.js';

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
};

const MAX_REQUEST_CHARS = 8000;
const MAX_PATHS = 30;
const MAX_PROJECT_FILES = 20;
const MAX_PROJECT_BYTES = 500000;
const PROJECT_REQUIRED_ACTIONS = new Set([
  'godot_validate', 'godot_test', 'godot_export',
  'blender_validate', 'blender_render', 'blender_export',
  'ffmpeg_probe', 'ffmpeg_transcode', 'vfx_composite', 'cgi_render',
]);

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

export function buildProjectFileBundle(files, validated) {
  if (!Array.isArray(files)) throw new Error('Private project files must be an array');
  if (files.length > MAX_PROJECT_FILES) throw new Error('Project bundle exceeds 20 files');
  const requested = new Set(validated.input_paths || []);
  const projectPath = String(validated.project_path || '').replace(/\/$/, '');
  const selected = [];
  const seen = new Set();
  for (const file of files) {
    if (!file || typeof file.path !== 'string' || typeof file.content !== 'string') {
      throw new Error('Invalid private project file record');
    }
    const path = normalizeArtifactPath(file.path);
    if (seen.has(path)) throw new Error('Duplicate project file path: ' + path);
    seen.add(path);
    const inProject = !projectPath || path === projectPath || path.startsWith(projectPath + '/');
    const requestedFile = requested.size === 0 || requested.has(path);
    if (!inProject || !requestedFile) continue;
    const content = validateArtifactContent(file.content);
    selected.push({
      path,
      content,
      mime_type: String(file.mime_type || 'text/plain; charset=utf-8').slice(0, 120),
    });
  }
  if (requested.size) {
    const included = new Set(selected.map(file => file.path));
    const missing = [...requested].filter(path => !included.has(normalizeArtifactPath(path)));
    if (missing.length) throw new Error('Requested project input file not found: ' + missing.slice(0, 3).join(', '));
  }
  const totalBytes = selected.reduce((sum, file) => sum + Buffer.byteLength(file.content, 'utf8'), 0);
  if (selected.length > MAX_PROJECT_FILES || totalBytes > MAX_PROJECT_BYTES) {
    throw new Error('Project bundle exceeds limits (20 files / 500 KB total)');
  }
  if (PROJECT_REQUIRED_ACTIONS.has(validated.action) && selected.length === 0) {
    throw new Error('This media action requires private project source files; write the project files first');
  }
  return selected;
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
  if (!Array.isArray(paths) || paths.length > MAX_PATHS ||
      paths.some(path => typeof path !== 'string' || !path.trim() || path.length > 240 ||
        path.startsWith('/') || path.split(/[\\/]/).includes('..'))) {
    throw new Error('input_paths must contain at most 30 safe relative paths');
  }
  const projectPath = args.project_path === undefined ? '' : String(args.project_path);
  if (projectPath && (projectPath.length > 240 || projectPath.startsWith('/') ||
      projectPath.split(/[\\/]/).includes('..'))) {
    throw new Error('project_path must be a safe relative path');
  }
  const normalizedPaths = paths.map(path => normalizeArtifactPath(path));
  const normalizedProjectPath = projectPath ? normalizeArtifactPath(projectPath) : '';
  return { action, feature: ACTIONS[action], request, input_paths: normalizedPaths, project_path: normalizedProjectPath };
}

export async function getMediaToolchainStatus({ env = process.env, fetchImpl = fetch } = {}) {
  const config = requiredEnv(env);
  if (!config.configured) return { status: 'not_configured', missing: config.missing, features: [] };
  try {
    const payload = await workerRequest(config.baseUrl + '/v1/media/capabilities', config.token, fetchImpl);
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

export async function dispatchMediaToolJob({ task, profile, args, projectFiles = [], env = process.env, fetchImpl = fetch }) {
  if (profile?.lifecycle_status !== 'company' || !Number.isInteger(Number(profile.company_id)) ||
      Number(task?.company_id) !== Number(profile.company_id)) {
    throw new Error('Media tool jobs are restricted to company agents on their assigned company task');
  }
  const validated = validateMediaToolRequest(args);
  const project_files = buildProjectFileBundle(projectFiles, validated);
  const config = requiredEnv(env);
  if (!config.configured) throw new Error('Media tool worker is not configured: ' + config.missing.join(', '));
  const capabilities = await workerRequest(config.baseUrl + '/v1/media/capabilities', config.token, fetchImpl);
  const features = Array.isArray(capabilities.features) ? capabilities.features : [];
  if (!features.includes(validated.feature)) {
    throw new Error('Media tool worker does not advertise required feature: ' + validated.feature);
  }
  const payload = await workerRequest(config.baseUrl + '/v1/media/jobs', config.token, fetchImpl, 'POST', {
    task_id: Number(task.id),
    company_id: Number(profile.company_id),
    action: validated.action,
    request: validated.request,
    project_path: validated.project_path,
    input_paths: validated.input_paths,
    project_files,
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
  const payload = await workerRequest(config.baseUrl + '/v1/media/jobs/' + encodeURIComponent(id), config.token, fetchImpl);
  if (Number(payload.task_id) !== Number(task.id) || Number(payload.company_id) !== Number(profile.company_id)) {
    throw new Error('Media worker job ownership mismatch');
  }
  return {
    ok: true,
    job_id: id,
    status: String(payload.status || 'unknown').slice(0, 40),
    result: payload.result && typeof payload.result === 'object' ? payload.result : null,
    artifacts: Array.isArray(payload.artifacts) ? payload.artifacts.slice(0, 30) : [],
    receipt: payload.receipt && typeof payload.receipt === 'object' ? payload.receipt : null,
  };
}
