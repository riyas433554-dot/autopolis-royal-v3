import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = await readFile(new URL('../src/pages/CompanyFleetReview.tsx', import.meta.url), 'utf8');
const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');

test('company review dashboard is routed and filters to canonical companies', () => {
  assert.match(app, /path="\/company-review" element={<CompanyFleetReviewPage \/>}/);
  assert.match(page, /filter\(row => row\.included\)/);
  assert.match(page, /sort\(\(a, b\) => a\.company_id - b\.company_id\)/);
});

test('readiness UI requires four checks, reviewer and evidence references before submit', () => {
  assert.match(page, /CHECKS = \[/);
  assert.match(page, /draft\.checks\.every\(Boolean\)/);
  assert.match(page, /draft\.reviewer\.trim\(\)/);
  assert.match(page, /evidence_refs\.length === 0/);
  assert.match(page, /review_status: status/);
});

test('gap review keeps hiring blocked and records remediation items', () => {
  assert.match(page, /Save gaps \/ keep hiring blocked/);
  assert.match(page, /reviewed_with_gaps/);
  assert.match(page, /remediation/);
});
