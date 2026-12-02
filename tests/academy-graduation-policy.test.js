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
