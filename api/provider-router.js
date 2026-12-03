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

export function isQuotaLimited(access) {
  return ['free', 'free-tier', 'free-quota', 'quota-limited', 'limited', 'rate-limited', 'trial', 'free-api']
    .includes(String(access || '').trim().toLowerCase().replace(/_/g, '-'));
}

function normalizeTasks(value) {
  return Array.isArray(value) && value.length ? value.map(String) : ['general'];
}

export function isDisallowedModel(provider, model, endpoint = '') {
  return /\\bdeepseek\\b/i.test([provider, model, endpoint].filter(Boolean).join(' '));
}

export function validateProviderEndpoint(value, env, provider) {
  let endpoint;
  try { endpoint = new URL(value); } catch { throw new Error('Invalid LLM endpoint URL for provider ' + provider); }
  if (endpoint.protocol !== 'https:') throw new Error('LLM provider endpoint must use HTTPS');
  if (endpoint.username || endpoint.password || endpoint.hash) throw new Error('LLM provider endpoint cannot contain credentials or a URL fragment');
  const allowed = new Set([
    'api.openai.com',
    'integrate.api.nvidia.com',
    ...(String(env.AUTOPOLIS_LLM_ALLOWED_HOSTS || '').split(',').map(host => host.trim().toLowerCase()).filter(Boolean)),
  ]);
  if (!allowed.has(endpoint.hostname.toLowerCase())) {
    throw new Error('LLM provider endpoint host ' + endpoint.hostname + ' is not in AUTOPOLIS_LLM_ALLOWED_HOSTS');
  }
  return endpoint.toString();
}

export function buildProviderRegistry(env = process.env) {
  const registry = [];
  const customKey = env.AUTOPOLIS_LLM_API_KEY || '';
  const nvidiaKey = env.NVIDIA_API_KEY || '';
  const configuredModel = env.AUTOPOLIS_LLM_MODEL || '';

  const customAccess = env.AUTOPOLIS_LLM_ACCESS || 'configured';
  const customEndpoint = env.AUTOPOLIS_LLM_BASE_URL || DEFAULT_OPENAI_ENDPOINT;
  if (customKey && configuredModel && !isQuotaLimited(customAccess) &&
      !isDisallowedModel('custom', configuredModel, customEndpoint)) {
    registry.push({
      provider: 'custom',
      apiKey: customKey,
      endpoint: validateProviderEndpoint(customEndpoint, env, 'custom'),
      model: configuredModel,
      tasks: ['*'],
      modelType: env.AUTOPOLIS_LLM_MODEL_TYPE || 'configured',
      access: customAccess,
      isDefault: true,
    });
  }
  const nvidiaAccess = env.AUTOPOLIS_NVIDIA_ACCESS || 'configured';
  const nvidiaEndpoint = env.AUTOPOLIS_NVIDIA_BASE_URL || DEFAULT_NVIDIA_ENDPOINT;
  const nvidiaModel = env.AUTOPOLIS_NVIDIA_MODEL || (customKey ? DEFAULT_NVIDIA_MODEL : configuredModel || DEFAULT_NVIDIA_MODEL);
  if (nvidiaKey && !isQuotaLimited(nvidiaAccess) &&
      !isDisallowedModel('nvidia', nvidiaModel, nvidiaEndpoint)) {
    registry.push({
      provider: 'nvidia',
      apiKey: nvidiaKey,
      endpoint: validateProviderEndpoint(nvidiaEndpoint, env, 'nvidia'),
      model: nvidiaModel,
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
    if (modelType !== 'open-weight' || isQuotaLimited(access)) continue;
    const providerName = item.provider.trim().toLowerCase();
    const providerEnv = providerName.toUpperCase().replace(/[^A-Z0-9]/g, '_');
    const providerKey = env['AUTOPOLIS_PROVIDER_' + providerEnv + '_API_KEY'] || compatibleKey;
    const providerEndpoint = env['AUTOPOLIS_PROVIDER_' + providerEnv + '_BASE_URL'] || compatibleEndpoint;
    if (!providerKey || !providerEndpoint || isDisallowedModel(providerName, item.model, providerEndpoint)) continue;
    registry.push({
      provider: providerName,
      apiKey: providerKey,
      endpoint: validateProviderEndpoint(providerEndpoint, env, providerName),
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
