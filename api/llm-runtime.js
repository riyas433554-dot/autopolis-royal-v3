let activeLlmRequests = 0;
const llmRequestWaiters = [];

async function withLlmRequestSlot(operation, maxConcurrency) {
  if (activeLlmRequests >= maxConcurrency) {
    await new Promise(resolve => llmRequestWaiters.push(resolve));
  } else {
    activeLlmRequests += 1;
  }
  try {
    return await operation();
  } finally {
    const next = llmRequestWaiters.shift();
    if (next) next();
    else activeLlmRequests -= 1;
  }
}

export function getLlmConfig() {
  const customKey = process.env.AUTOPOLIS_LLM_API_KEY;
  const nvidiaKey = process.env.NVIDIA_API_KEY;
  const endpoint = process.env.AUTOPOLIS_LLM_BASE_URL ||
    (nvidiaKey ? 'https://integrate.api.nvidia.com/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions');
  let localHttp = false;
  try {
    const parsed = new URL(endpoint);
    localHttp = parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
  } catch {
    localHttp = false;
  }
  const provider = customKey ? 'custom' : nvidiaKey ? 'nvidia' : localHttp ? 'local' : '';
  const requestedConcurrency = Number(process.env.AUTOPOLIS_LLM_MAX_CONCURRENCY || 2);
  return {
    provider,
    apiKey: customKey || nvidiaKey || '',
    model: process.env.AUTOPOLIS_LLM_MODEL ||
      (provider === 'nvidia' ? 'nvidia/nemotron-3.5-super-vl-120b-a12b' : ''),
    endpoint,
    maxTokens: (() => {
      const value = Number(process.env.AUTOPOLIS_LLM_MAX_TOKENS || 8000);
      return Number.isInteger(value) && value >= 1024 && value <= 16000 ? value : 8000;
    })(),
    maxConcurrency: Number.isInteger(requestedConcurrency) && requestedConcurrency >= 1 && requestedConcurrency <= 5
      ? requestedConcurrency
      : 2,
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

function retryDelayMs(response, retryIndex, baseDelayMs) {
  const retryAfter = response.headers?.get?.('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    const dateDelay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
    if (Number.isFinite(dateDelay) && dateDelay >= 0) return Math.min(30000, dateDelay);
  }
  return Math.min(30000, baseDelayMs * (2 ** retryIndex));
}

async function fetchWithRateLimitRetry(url, init, options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const sleepImpl = options.sleepImpl || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const retries = Number.isInteger(options.rateLimitRetries) && options.rateLimitRetries >= 0
    ? Math.min(5, options.rateLimitRetries)
    : 3;
  const baseDelayMs = Number.isFinite(options.retryDelayMs) && options.retryDelayMs >= 0
    ? Math.min(10000, options.retryDelayMs)
    : 1000;

  for (let attempt = 0; ; attempt += 1) {
    const response = await fetchImpl(url, {
      ...init,
      signal: AbortSignal.timeout(90000),
    });
    if (response.status !== 429 || attempt >= retries) return response;
    await sleepImpl(retryDelayMs(response, attempt, baseDelayMs));
  }
}

export async function callChatCompletion(config, messages, maxTokens, options = {}) {
  const endpoint = new URL(config.endpoint);
  const localHttp = endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(endpoint.hostname);
  if (!config.model || (!config.apiKey && !localHttp)) throw new Error('LLM runtime is not configured');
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

  let response = await withLlmRequestSlot(
    () => fetchWithRateLimitRetry(endpoint, {
      method: 'POST',
      headers: {
        ...(config.apiKey ? { Authorization: 'Bearer ' + config.apiKey } : {}),
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    }, options),
    Number.isInteger(config.maxConcurrency) && config.maxConcurrency >= 1 && config.maxConcurrency <= 5
      ? config.maxConcurrency
      : 2,
  );
  let payload = await readJson(response);
  if (response.status === 202 && isNvidia) {
    const requestId = response.headers.get('NVCF-REQID') || payload?.requestId || payload?.request_id;
    if (!requestId || String(requestId).length > 64) throw new Error('NVIDIA returned pending status without a valid request id');
    const statusUrl = new URL('/v1/status/' + encodeURIComponent(String(requestId)), endpoint.origin);
    const pollDeadline = Date.now() + 60000;
    let fulfilled = false;
    for (let attempt = 0; attempt < 40 && Date.now() < pollDeadline; attempt++) {
      await new Promise(resolve => setTimeout(resolve, Math.min(1500, Math.max(0, pollDeadline - Date.now()))));
      response = await fetch(statusUrl, {
        headers: { Authorization: 'Bearer ' + config.apiKey, Accept: 'application/json', 'NVCF-POLL-SECONDS': '10' },
        signal: AbortSignal.timeout(Math.min(10000, Math.max(1000, pollDeadline - Date.now()))),
      });
      payload = await readJson(response);
      if (response.status === 202) continue;
      if (!response.ok) throw new Error(providerError(payload, response.status));
      fulfilled = true;
      break;
    }
    if (!fulfilled) throw new Error('NVIDIA inference is still pending after 60 seconds; retry the task');
  }
  if (!response.ok) {
    const detail = providerError(payload, response.status);
    if (response.status === 429) {
      throw new Error('LLM provider rate limit persisted after retries: ' + detail);
    }
    throw new Error(detail);
  }
  return payload;
}
