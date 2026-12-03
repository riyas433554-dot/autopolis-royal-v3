import { buildProviderRegistry, routeModelForTask } from './provider-router.js';

export function getLlmConfig({ task = {}, agentId, role } = {}) {
  const registry = buildProviderRegistry(process.env);
  let assignments = {};
  if (process.env.AUTOPOLIS_AGENT_MODEL_ASSIGNMENTS) {
    try {
      assignments = JSON.parse(process.env.AUTOPOLIS_AGENT_MODEL_ASSIGNMENTS);
      if (!assignments || typeof assignments !== 'object' || Array.isArray(assignments)) throw new Error();
    } catch {
      throw new Error('AUTOPOLIS_AGENT_MODEL_ASSIGNMENTS must be a JSON object');
    }
  }
  const routed = routeModelForTask({ ...task, agentId, role }, registry, assignments);
  const compatible = registry.filter(item =>
    item.model !== routed.model || item.provider !== routed.provider
  ).filter(item => item.tasks.includes(routed.taskType) || item.tasks.includes('*'));
  return {
    provider: routed.provider,
    apiKey: routed.apiKey,
    model: routed.model,
    endpoint: routed.endpoint,
    access: routed.access,
    taskType: routed.taskType,
    selection: routed.selection,
    // Explicit agent/role/task assignments remain strict; normal routing can
    // fail over only to configured providers supporting the same task.
    fallbackProviders: routed.selection === 'assigned' ? [] : compatible,
    maxTokens: (() => {
      const value = Number(process.env.AUTOPOLIS_LLM_MAX_TOKENS || 8000);
      return Number.isInteger(value) && value >= 1024 && value <= 16000 ? value : 8000;
    })(),
  };
}

export function responseText(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) return content.map(part => typeof part?.text === 'string' ? part.text : '').join('').trim();
  return '';
}

async function readJson(response) {
  return response.json().catch(() => null);
}

function providerError(payload, status) {
  return String(payload?.error?.message || payload?.message || payload?.detail || 'LLM provider returned HTTP ' + status).slice(0, 500);
}

const cooldowns = new Map();
const DEFAULT_COOLDOWN_MS = 30_000;
const MAX_PROVIDER_ATTEMPTS = 3;

function providerKey(provider) {
  return [provider.provider, provider.model, provider.endpoint].join('|');
}

function retryableStatus(status) {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

function retryableNetworkError(error) {
  return error instanceof TypeError || error?.name === 'AbortError' || error?.name === 'TimeoutError' ||
    error?.code === 'ECONNRESET' || error?.code === 'ETIMEDOUT' || error?.code === 'EAI_AGAIN';
}

async function requestProvider(config, messages, maxTokens, options) {
  const endpoint = new URL(config.endpoint);
  const localHttp = endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(endpoint.hostname);
  if (endpoint.protocol !== 'https:' && !localHttp) throw new Error('LLM endpoint must use HTTPS (HTTP allowed only for localhost)');
  const isNvidia = config.provider === 'nvidia' || endpoint.hostname === 'integrate.api.nvidia.com';
  const body = {
    model: config.model,
    messages,
    temperature: options.temperature ?? 0.2,
    max_tokens: maxTokens,
    stream: false,
  };
  if (isNvidia && options.reasoningEffort) body.reasoning_effort = options.reasoningEffort;
  if (options.tools) body.tools = options.tools;
  if (options.toolChoice) body.tool_choice = options.toolChoice;
  if (options.parallelToolCalls !== undefined) body.parallel_tool_calls = options.parallelToolCalls;
  if (options.responseFormat) body.response_format = options.responseFormat;

  const fetchImpl = options.fetchImpl || fetch;
  let response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + config.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90000),
  });
  let payload = await readJson(response);
  if (response.status === 202 && isNvidia) {
    const requestId = response.headers.get('NVCF-REQID') || payload?.requestId || payload?.request_id;
    if (!requestId || String(requestId).length > 64) {
      const error = new Error('NVIDIA returned pending status without a valid request id');
      error.requestAccepted = true;
      throw error;
    }
    const statusUrl = new URL('/v1/status/' + encodeURIComponent(String(requestId)), endpoint.origin);
    const pollDeadline = Date.now() + 60000;
    let fulfilled = false;
    for (let attempt = 0; attempt < 40 && Date.now() < pollDeadline; attempt++) {
      await new Promise(resolve => setTimeout(resolve, Math.min(1500, Math.max(0, pollDeadline - Date.now()))));
      try {
        response = await fetchImpl(statusUrl, {
          headers: { Authorization: 'Bearer ' + config.apiKey, Accept: 'application/json', 'NVCF-POLL-SECONDS': '10' },
          signal: AbortSignal.timeout(Math.min(10000, Math.max(1000, pollDeadline - Date.now()))),
        });
      } catch (error) {
        error.requestAccepted = true;
        throw error;
      }
      payload = await readJson(response);
      if (response.status === 202) continue;
      if (!response.ok) {
        const error = new Error(providerError(payload, response.status));
        error.status = response.status;
        error.requestAccepted = true;
        throw error;
      }
      fulfilled = true;
      break;
    }
    if (!fulfilled) {
      const error = new Error('NVIDIA inference is still pending after 60 seconds; retry the task');
      error.requestAccepted = true;
      throw error;
    }
  }
  if (!response.ok) {
    const error = new Error(providerError(payload, response.status));
    error.status = response.status;
    throw error;
  }
  return payload;
}

export async function callChatCompletion(config, messages, maxTokens, options = {}) {
  if (!config.apiKey || !config.model) throw new Error('LLM runtime is not configured');
  const providers = [config, ...(Array.isArray(config.fallbackProviders) ? config.fallbackProviders : [])]
    .filter(item => item?.apiKey && item?.model && item?.endpoint)
    .filter((item, index, all) => all.findIndex(other => providerKey(other) === providerKey(item)) === index)
    .slice(0, Math.max(1, Math.min(MAX_PROVIDER_ATTEMPTS, Number(options.maxProviderAttempts) || MAX_PROVIDER_ATTEMPTS)));
  if (!providers.length) throw new Error('No configured LLM provider available');

  const now = typeof options.now === 'function' ? options.now : Date.now;
  const cooldownMs = Number.isFinite(options.cooldownMs) ? Math.max(0, options.cooldownMs) : DEFAULT_COOLDOWN_MS;
  const currentTime = now();
  const ready = providers.filter(item => (cooldowns.get(providerKey(item)) || 0) <= currentTime);
  // If every candidate is cooling down, make one bounded attempt against the
  // earliest-expiring candidate rather than leaving the task permanently stuck.
  const candidates = ready.length ? ready : [providers.slice().sort((a, b) =>
    (cooldowns.get(providerKey(a)) || 0) - (cooldowns.get(providerKey(b)) || 0)
  )[0]];

  let lastError;
  for (const provider of candidates) {
    try {
      const payload = await requestProvider(provider, messages, maxTokens, options);
      cooldowns.delete(providerKey(provider));
      return payload;
    } catch (error) {
      lastError = error;
      const transient = retryableStatus(error?.status) || retryableNetworkError(error);
      if (!transient || error?.requestAccepted) throw error;
      cooldowns.set(providerKey(provider), now() + cooldownMs);
    }
  }
  throw lastError || new Error('All configured LLM providers failed');
}

// Exposed for deterministic unit-test isolation; does not alter provider config.
export function resetProviderCooldowns() {
  cooldowns.clear();
}
