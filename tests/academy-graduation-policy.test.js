import test from 'node:test';
import assert from 'node:assert/strict';
import { validateTrainNextRequest } from '../api/academy-graduation-policy.js';

test('train_next rejects a company_id so training cannot bypass interview and explicit hiring', () => {
  assert.deepEqual(
    validateTrainNextRequest({ action: 'train_next', company_id: 12 }),
    { ok: false, status: 400, error: 'Training cannot hire an agent; use the separate hire action after interview eligibility.' },
  );
});

test('train_next accepts a training-only request', () => {
  assert.deepEqual(validateTrainNextRequest({ action: 'train_next' }), { ok: true });
});

test('train_next rejects malformed company_id rather than silently ignoring it', () => {
  assert.deepEqual(
    validateTrainNextRequest({ action: 'train_next', company_id: 'not-a-company' }),
    { ok: false, status: 400, error: 'Training cannot hire an agent; use the separate hire action after interview eligibility.' },
  );
});

import { buildIndependentEvaluatorConfig } from '../api/academy-graduation-policy.js';

test('independent evaluator requires its own configured model, key and endpoint', () => {
  const submission = { model: 'submission-model', endpoint: 'https://submit.example/v1/chat/completions' };
  assert.throws(() => buildIndependentEvaluatorConfig(submission, {}), /independent evaluator configuration/);
});

test('independent evaluator rejects the submission model or provider endpoint', () => {
  const submission = { model: 'submission-model', endpoint: 'https://submit.example/v1/chat/completions' };
  const base = {
    AUTOPOLIS_LLM_EVALUATOR_API_KEY: 'evaluator-key',
    AUTOPOLIS_LLM_EVALUATOR_BASE_URL: 'https://evaluate.example/v1/chat/completions',
  };
  assert.throws(() => buildIndependentEvaluatorConfig(submission, {
    ...base, AUTOPOLIS_LLM_EVALUATOR_MODEL: 'submission-model',
  }), /must differ/);
  assert.throws(() => buildIndependentEvaluatorConfig(submission, {
    ...base, AUTOPOLIS_LLM_EVALUATOR_MODEL: 'judge-model',
    AUTOPOLIS_LLM_EVALUATOR_BASE_URL: 'https://submit.example/v1/chat/completions',
  }), /different provider host/);
});

test('independent evaluator uses a distinct HTTPS provider and disables fallback', () => {
  const result = buildIndependentEvaluatorConfig(
    { model: 'submission-model', endpoint: 'https://submit.example/v1/chat/completions', fallbackProviders: [{ model: 'backup' }] },
    {
      AUTOPOLIS_LLM_EVALUATOR_API_KEY: 'evaluator-key',
      AUTOPOLIS_LLM_EVALUATOR_BASE_URL: 'https://evaluate.example/v1/chat/completions',
      AUTOPOLIS_LLM_EVALUATOR_MODEL: 'judge-model',
    },
  );
  assert.equal(result.model, 'judge-model');
  assert.equal(result.apiKey, 'evaluator-key');
  assert.equal(new URL(result.endpoint).hostname, 'evaluate.example');
  assert.deepEqual(result.fallbackProviders, []);
});
