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
  if (model === submissionConfig.model) {
    throw new Error('Academy evaluator model must differ from the submission model');
  }
  let endpoint;
  try { endpoint = new URL(endpointValue); } catch {
    throw new Error('Academy evaluator endpoint must be a valid HTTPS URL');
  }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash) {
    throw new Error('Academy evaluator endpoint must use credential-free HTTPS');
  }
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
    fallbackProviders: [],
  };
}
