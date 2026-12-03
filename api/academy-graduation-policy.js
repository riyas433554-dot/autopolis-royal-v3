import { isDisallowedModel, isQuotaLimited, validateProviderEndpoint } from './provider-router.js';

export function validateTrainNextRequest(body = {}) {
  if (Object.prototype.hasOwnProperty.call(body, 'company_id')) {
    return {
      ok: false,
      status: 400,
      error: 'Training cannot hire an agent; use the separate hire action after interview eligibility.',
    };
  }
  return { ok: true };
}

export function buildIndependentEvaluatorConfig(submissionConfig, env = process.env) {
  const apiKey = String(env.AUTOPOLIS_LLM_EVALUATOR_API_KEY || '').trim();
  const model = String(env.AUTOPOLIS_LLM_EVALUATOR_MODEL || '').trim();
  const endpointValue = String(env.AUTOPOLIS_LLM_EVALUATOR_BASE_URL || '').trim();
  if (!apiKey || !model || !endpointValue) {
    throw new Error('A separate Academy independent evaluator configuration is required: set AUTOPOLIS_LLM_EVALUATOR_API_KEY, AUTOPOLIS_LLM_EVALUATOR_BASE_URL and AUTOPOLIS_LLM_EVALUATOR_MODEL.');
  }
  if (apiKey === String(submissionConfig.apiKey || '')) {
    throw new Error('Academy evaluator must use a separate API key from the submission model');
  }
  if (model.toLowerCase() === String(submissionConfig.model || '').toLowerCase()) {
    throw new Error('Academy evaluator model must differ from the submission model');
  }
  const access = String(env.AUTOPOLIS_LLM_EVALUATOR_ACCESS || 'configured');
  if (isQuotaLimited(access)) {
    throw new Error('Academy evaluator cannot use a free or quota-limited model');
  }
  if (isDisallowedModel('academy-evaluator', model, endpointValue)) {
    throw new Error('DeepSeek is disabled for Autopolis model routing');
  }
  const endpointValueValidated = validateProviderEndpoint(endpointValue, env, 'academy-evaluator');
  const endpoint = new URL(endpointValueValidated);
  let submissionEndpoint;
  try { submissionEndpoint = new URL(submissionConfig.endpoint); } catch {
    throw new Error('Submission provider endpoint is invalid');
  }
  if (endpoint.hostname.toLowerCase() === submissionEndpoint.hostname.toLowerCase()) {
    throw new Error('Academy evaluator must use a different provider host from the submission model');
  }
  return {
    ...submissionConfig,
    provider: 'academy-evaluator',
    apiKey,
    model,
    endpoint: endpoint.toString(),
    access,
    fallbackProviders: [],
  };
}

export function assertTrainingCycleStarted(started) {
  if (started?.already_in_progress) {
    const error = new Error('Academy training is already in progress for this agent');
    error.statusCode = 409;
    throw error;
  }
  const cycleId = Number(started?.cycle_id);
  if (!started?.ok || !Number.isInteger(cycleId) || cycleId < 1) {
    throw new Error('Academy training cycle could not be started');
  }
  return { ...started, cycle_id: cycleId };
}
