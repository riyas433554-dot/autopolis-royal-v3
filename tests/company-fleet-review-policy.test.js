import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCompanyReadyReview } from '../api/company-fleet-review-policy.js';

const readyReview = {
  tools_verified: true,
  launch_backlog_complete: true,
  acceptance_tests_passed: true,
  deliverables_verified: true,
  reviewer: 'owner',
  evidence_refs: ['https://example.test/build-log'],
};

test('company readiness requires every operational gate and evidence', () => {
  assert.equal(validateCompanyReadyReview(readyReview).ok, true);
  assert.equal(validateCompanyReadyReview({ ...readyReview, tools_verified: false }).ok, false);
  assert.equal(validateCompanyReadyReview({ ...readyReview, evidence_refs: [] }).ok, false);
});

test('reviewer and evidence references are bounded and validated', () => {
  assert.equal(validateCompanyReadyReview({ ...readyReview, reviewer: '  ' }).ok, false);
  assert.equal(validateCompanyReadyReview({ ...readyReview, evidence_refs: [42] }).ok, false);
  assert.equal(validateCompanyReadyReview({ ...readyReview, evidence_refs: ['x'.repeat(501)] }).ok, false);
});
