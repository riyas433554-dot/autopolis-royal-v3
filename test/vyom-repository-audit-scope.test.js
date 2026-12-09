import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAutopolisScopeAudit } from '../api/vyom-bridge-policy.js';

test('repository binding audit excludes company 16 while active-company inventory still includes it', () => {
  const companies = Array.from({ length: 37 }, (_, index) => ({
    id: index + 14,
    name: 'Company ' + (index + 14),
  }));
  const audit = buildAutopolisScopeAudit({
    companies,
    missingRepositoryCompanyIds: [15],
  });

  assert.equal(audit.actual.companies.active_scope, 37);
  const finding = audit.findings.find(item => item.key === 'repository_bindings');
  assert.equal(finding.expected, 36);
  assert.equal(finding.actual, 35);
  assert.equal(finding.gap, 1);

  const excludedScopes = buildAutopolisScopeAudit({
    companies,
    missingRepositoryCompanyIds: [15, 16, 51],
  });
  const eligibleFinding = excludedScopes.findings.find(item => item.key === 'repository_bindings');
  assert.equal(eligibleFinding.expected, 36);
  assert.equal(eligibleFinding.actual, 35);
  assert.equal(eligibleFinding.gap, 1);
});
