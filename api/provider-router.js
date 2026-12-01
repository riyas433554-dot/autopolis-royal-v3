const DEFAULT_NVIDIA_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
const DEFAULT_NVIDIA_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';
const DEFAULT_OPENAI_ENDPOINT = 'https://api.openai.com/v1/chat/completions';

function parseModelList(value) {
  if (!value) return [];
  let parsed;
  try { parsed = JSON.parse(value); } catch { throw new Error('AUTOPOLIS_OPENAI_COMPAT_MODELS must be valid JSON'); }
  if (!Array.isArray(parsed)) throw new Error('AUTOPOLIS_OPENAI_COMPAT_MODELS must be a JSON array');
  return parsed;
}

function isQuotaLimited(access) {
  return ['free', 'free-tier', 'free-quota', 'quota-limited', 'limited', 'rate-limited', 'trial', 'free-api']
    .includes(String(access || '').trim().toLowerCase().replace(/_/g, '-'));
}

function normalizeTasks(value) {
  return Array.isArray(value) && value.length ? value.map(String) : ['general'];
}

export function buildProviderRegistry(env = process.env, { includeQuotaLimited = false } = {}) {
  const registry = [];
  const customKey = env.AUTOPOLIS_LLM_API_KEY || '';
  const nvidiaKey = env.NVIDIA_API_KEY || '';
  const configuredModel = env.AUTOPOLIS_LLM_MODEL || '';

  const customAccess = env.AUTOPOLIS_LLM_ACCESS || 'configured';
  if (customKey && configuredModel && (!isQuotaLimited(customAccess) || includeQuotaLimited)) {
    registry.push({
      provider: 'custom',
      apiKey: customKey,
      endpoint: env.AUTOPOLIS_LLM_BASE_URL || DEFAULT_OPENAI_ENDPOINT,
      model: configuredModel,
      tasks: ['*'],
      modelType: env.AUTOPOLIS_LLM_MODEL_TYPE || 'configured',
      access: customAccess,
      isDefault: true,
    });
  }
  const nvidiaAccess = env.AUTOPOLIS_NVIDIA_ACCESS || 'configured';
  if (nvidiaKey && (!isQuotaLimited(nvidiaAccess) || includeQuotaLimited)) {
    registry.push({
      provider: 'nvidia',
      apiKey: nvidiaKey,
      endpoint: env.AUTOPOLIS_LLM_BASE_URL || DEFAULT_NVIDIA_ENDPOINT,
      model: env.AUTOPOLIS_NVIDIA_MODEL || (customKey ? DEFAULT_NVIDIA_MODEL : configuredModel || DEFAULT_NVIDIA_MODEL),
      tasks: ['*'],
      modelType: 'open-weight',
      access: nvidiaAccess,
      isDefault: !customKey,
    });
  }

  const compatibleKey = env.AUTOPOLIS_OPENAI_COMPAT_API_KEY || '';
  const compatibleEndpoint = env.AUTOPOLIS_OPENAI_COMPAT_BASE_URL || '';
  for (const item of parseModelList(env.AUTOPOLIS_OPENAI_COMPAT_MODELS)) {
    if (!item || typeof item.provider !== 'string' || typeof item.model !== 'string' || !item.provider.trim() || !item.model.trim()) continue;
    const modelType = String(item.modelType || item.model_type || '').trim().toLowerCase();
    const access = String(item.access || '').trim().toLowerCase();
    if (modelType !== 'open-weight' || (isQuotaLimited(access) && !includeQuotaLimited)) continue;
    const providerName = item.provider.trim().toLowerCase();
    const providerEnv = providerName.toUpperCase().replace(/[^A-Z0-9]/g, '_');
    const providerKey = env['AUTOPOLIS_PROVIDER_' + providerEnv + '_API_KEY'] || compatibleKey;
    const providerEndpoint = env['AUTOPOLIS_PROVIDER_' + providerEnv + '_BASE_URL'] || compatibleEndpoint;
    if (!providerKey || !providerEndpoint) continue;
    registry.push({
      provider: providerName,
      apiKey: providerKey,
      endpoint: providerEndpoint,
      model: item.model.trim(),
      tasks: normalizeTasks(item.tasks),
      modelType,
      access: access || 'configured',
      isDefault: item.default === true,
    });
  }

  const unique = registry.filter((item, index) =>
    registry.findIndex(candidate => candidate.provider === item.provider && candidate.model === item.model) === index);
  if (!unique.length || !unique.some(item => item.apiKey && item.model && item.endpoint)) {
    throw new Error('No LLM provider configured. Set NVIDIA_API_KEY, AUTOPOLIS_LLM_API_KEY, or OpenAI-compatible provider credentials.');
  }
  return unique;
}


export function buildAcademyFreeProviderRegistry(env = process.env) {
  let allowlist;
  try {
    allowlist = JSON.parse(env.AUTOPOLIS_ACADEMY_FREE_MODELS || '[]');
  } catch {
    throw new Error('AUTOPOLIS_ACADEMY_FREE_MODELS must be a JSON array of exact provider:model entries');
  }
  if (!Array.isArray(allowlist) || allowlist.some(value => typeof value !== 'string' || !value.trim() || !value.includes(':'))) {
    throw new Error('Academy free-only training requires an explicit free-model allowlist');
  }
  const allowed = new Set(allowlist.map(value => value.trim()));
  if (!allowed.size) {
    throw new Error('Academy free-only training requires an explicit free-model allowlist');
  }
  const candidates = buildProviderRegistry(env, { includeQuotaLimited: true });
  const registry = candidates.filter(item =>
    isQuotaLimited(item.access) && allowed.has(item.provider + ':' + item.model));
  if (!registry.length) {
    throw new Error('No allowlisted quota-limited Academy model is configured; training stopped before model calls');
  }
  return registry;
}

export function inferTaskType(task = {}) {
  const explicit = String(task.taskType || task.task_type || '').trim().toLowerCase();
  if (explicit) return explicit;
  const text = [task.deliverable_type, task.title, task.description, task.role].filter(Boolean).join(' ').toLowerCase();
  if (/code|software|debug|program|game|godot|web|app|api|script/.test(text)) return 'coding';
  if (/plan|strategy|architect|research|roadmap|analysis/.test(text)) return 'planning';
  if (/video|film|movie|anime|reel|cinematic|ffmpeg|edit/.test(text)) return 'video';
  if (/image|visual|design|blender|3d|cgi|vfx|render/.test(text)) return 'visual';
  return 'general';
}

export function routeModelForTask(task = {}, registry, assignments = {}) {
  if (!Array.isArray(registry) || !registry.length) throw new Error('Provider registry is empty');
  const taskType = inferTaskType(task);
  const agentId = task.agentId ?? task.agent_id;
  const role = String(task.role || '').trim().toLowerCase();
  const assignment = (agentId != null && assignments[String(agentId)]) ||
    (role && assignments['role:' + role]) ||
    assignments[taskType];
  if (assignment) {
    const assigned = registry.find(item => item.model === assignment || item.provider + ':' + item.model === assignment);
    if (!assigned) throw new Error('Assigned model is not configured: ' + assignment);
    return { ...assigned, taskType, selection: 'assigned' };
  }

  const exactMatches = registry.filter(item => item.tasks.includes(taskType));
  const compatible = exactMatches.length
    ? exactMatches
    : registry.filter(item => item.tasks.includes('*'));
  if (!compatible.length) {
    const defaultModel = registry.find(item => item.isDefault && item.apiKey && item.model);
    const fallbackModel = defaultModel || registry.find(item => item.apiKey && item.model && item.endpoint);
    if (!fallbackModel) throw new Error('No configured model supports task category: ' + taskType);
    return { ...fallbackModel, taskType, selection: defaultModel ? 'default-fallback' : 'registry-fallback' };
  }
  const selected = compatible.find(item => item.isDefault) || compatible[0];
  return { ...selected, taskType, selection: 'task-route' };
}
