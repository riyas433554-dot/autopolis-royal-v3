'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';
import { computeScore, selectBestSpecialist } from '../autopolis-intelligence-v2/specialist-scorer/index.js';

const baseSpecialist = {
  id: 'spec-1',
  available: true,
  managementSubnet: '10.0.0.0/24',
  skills: ['routing', 'bgp'],
  level: 3,
  lastAssignment: '2024-01-01T00:00:00Z',
  successHistory: { total: 10, successes: 8 },
};

const baseTask = {
  requiredSkills: ['routing'],
  managementSubnet: '10.0.0.5',
  complexity: 3,
};

test('computeScore returns eligible specialist with full breakdown', () => {
  const result = computeScore(baseSpecialist, baseTask);
  assert.equal(result.eligible, true);
  assert.equal(result.specialistId, 'spec-1');
  assert.ok(result.score > 0);
  assert.ok(result.score <= 1);
  assert.equal(Object.keys(result.breakdown).length, 5);
  assert.equal(result.reasons.length, 0);
});

test('unavailable specialist is ineligible', () => {
  const result = computeScore({ ...baseSpecialist, available: false }, baseTask);
  assert.equal(result.eligible, false);
  assert.equal(result.score, -Infinity);
  assert.ok(result.reasons.includes('specialist_not_available'));
});

test('management-subnet mismatch is ineligible', () => {
  const result = computeScore(
    { ...baseSpecialist, managementSubnet: '192.168.0.0/24' },
    baseTask
  );
  assert.equal(result.eligible, false);
  assert.equal(result.score, -Infinity);
  assert.ok(result.reasons.includes('management_subnet_mismatch'));
});

test('selectBestSpecialist returns null when none eligible', () => {
  const result = selectBestSpecialist(
    [{ ...baseSpecialist, available: false }],
    baseTask
  );
  assert.equal(result, null);
});

test('selectBestSpecialist picks highest score', () => {
  const specialists = [
    { ...baseSpecialist, id: 'spec-a', successHistory: { total: 10, successes: 5 } },
    { ...baseSpecialist, id: 'spec-b', successHistory: { total: 10, successes: 9 } },
  ];
  const result = selectBestSpecialist(specialists, baseTask);
  assert.equal(result.specialistId, 'spec-b');
});

test('deterministic tie-breaking by specialist id ascending', () => {
  const specialists = [
    { ...baseSpecialist, id: 'spec-z' },
    { ...baseSpecialist, id: 'spec-a' },
  ];
  const result = selectBestSpecialist(specialists, baseTask);
  assert.equal(result.specialistId, 'spec-a');
});

test('throwing gate fails closed', () => {
  const result = computeScore(baseSpecialist, baseTask, {
    gates: [() => {
      throw new Error('boom');
    }],
  });
  assert.equal(result.eligible, false);
  assert.ok(result.reasons.includes('gate_threw'));
});

test('gate returning false fails closed', () => {
  const result = computeScore(baseSpecialist, baseTask, {
    gates: [() => false],
  });
  assert.equal(result.eligible, false);
  assert.ok(result.reasons.includes('gate_rejected'));
});

test('gate returning non-true value fails closed', () => {
  const result = computeScore(baseSpecialist, baseTask, {
    gates: [() => 'yes'],
  });
  assert.equal(result.eligible, false);
  assert.ok(result.reasons.includes('gate_rejected'));
});

test('gate returning true keeps specialist eligible', () => {
  const result = computeScore(baseSpecialist, baseTask, {
    gates: [() => true],
  });
  assert.equal(result.eligible, true);
});

test('invalid timestamp is treated safely (neutral recency)', () => {
  const result = computeScore(
    { ...baseSpecialist, lastAssignment: 'not-a-date' },
    baseTask
  );
  assert.equal(result.eligible, true);
  assert.equal(result.breakdown.recency, 0.5);
});

test('future timestamp is treated as now (recency 1.0)', () => {
  const result = computeScore(
    { ...baseSpecialist, lastAssignment: '2099-01-01T00:00:00Z' },
    baseTask,
    { now: '2024-06-01T00:00:00Z' }
  );
  assert.equal(result.eligible, true);
  assert.equal(result.breakdown.recency, 1);
});

test('missing lastAssignment gives neutral recency', () => {
  const { lastAssignment, ...rest } = baseSpecialist;
  const result = computeScore(rest, baseTask);
  assert.equal(result.breakdown.recency, 0.5);
});

test('capability score reflects skill coverage', () => {
  const result = computeScore(
    { ...baseSpecialist, skills: ['routing', 'bgp'] },
    { ...baseTask, requiredSkills: ['routing', 'bgp', 'ospf'] }
  );
  assert.equal(result.breakdown.capability, 2 / 3);
});

test('empty required skills gives capability 1.0', () => {
  const result = computeScore(baseSpecialist, { ...baseTask, requiredSkills: [] });
  assert.equal(result.breakdown.capability, 1);
});

test('complexity score is 1.0 when level matches complexity', () => {
  const result = computeScore(
    { ...baseSpecialist, level: 3 },
    { ...baseTask, complexity: 3 }
  );
  assert.equal(result.breakdown.complexity, 1);
});

test('complexity score decays with level gap', () => {
  const result = computeScore(
    { ...baseSpecialist, level: 1 },
    { ...baseTask, complexity: 5 }
  );
  assert.equal(result.breakdown.complexity, 0);
});

test('custom weights are respected', () => {
  const result = computeScore(baseSpecialist, baseTask, {
    weights: { capability: 1, availability: 0, successHistory: 0, recency: 0, complexity: 0 },
  });
  assert.equal(result.breakdown.capability, 1);
  assert.equal(result.score, 1);
});

test('selectBestSpecialist ignores ineligible specialists', () => {
  const specialists = [
    { ...baseSpecialist, id: 'spec-unavailable', available: false },
    { ...baseSpecialist, id: 'spec-ok', successHistory: { total: 10, successes: 9 } },
  ];
  const result = selectBestSpecialist(specialists, baseTask);
  assert.equal(result.specialistId, 'spec-ok');
});

test('empty specialist list returns null', () => {
  assert.equal(selectBestSpecialist([], baseTask), null);
});

test('invalid specialist object is ineligible', () => {
  const result = computeScore(null, baseTask);
  assert.equal(result.eligible, false);
  assert.equal(result.score, -Infinity);
});

test('CIDR subnet match includes host IP', () => {
  const result = computeScore(
    { ...baseSpecialist, managementSubnet: '10.0.0.0/24' },
    { ...baseTask, managementSubnet: '10.0.0.99' }
  );
  assert.equal(result.eligible, true);
});

test('CIDR subnet match excludes different subnet', () => {
  const result = computeScore(
    { ...baseSpecialist, managementSubnet: '10.0.1.0/24' },
    { ...baseTask, managementSubnet: '10.0.0.99' }
  );
  assert.equal(result.eligible, false);
});

test('recency decays to 0 at 30+ days', () => {
  const result = computeScore(
    { ...baseSpecialist, lastAssignment: '2024-05-01T00:00:00Z' },
    baseTask,
    { now: '2024-06-01T00:00:00Z' }
  );
  assert.equal(result.breakdown.recency, 0);
});

test('recency is 1.0 when lastAssignment is now', () => {
  const now = '2024-06-01T00:00:00Z';
  const result = computeScore(
    { ...baseSpecialist, lastAssignment: now },
    baseTask,
    { now }
  );
  assert.equal(result.breakdown.recency, 1);
});


test('invalid task fails closed without throwing', () => {
  const result = computeScore(baseSpecialist, null);
  assert.equal(result.eligible, false);
  assert.equal(result.score, -Infinity);
  assert.ok(result.reasons.includes('invalid_task'));
});

test('null specialist fails closed without throwing', () => {
  const result = computeScore(null, baseTask);
  assert.equal(result.eligible, false);
  assert.equal(result.score, -Infinity);
  assert.ok(result.reasons.includes('invalid_specialist'));
});

test('zero-prefix CIDR matches any valid IPv4 host', () => {
  const result = computeScore(
    { ...baseSpecialist, managementSubnet: '0.0.0.0/0' },
    { ...baseTask, managementSubnet: '203.0.113.44' }
  );
  assert.equal(result.eligible, true);
});

test('invalid IPv4 octets fail the management-subnet gate', () => {
  const result = computeScore(
    { ...baseSpecialist, managementSubnet: '10.0.0.999/24' },
    { ...baseTask, managementSubnet: '10.0.0.5' }
  );
  assert.equal(result.eligible, false);
});

test('invalid weight totals are rejected', () => {
  assert.throws(() => computeScore(baseSpecialist, baseTask, {
    weights: { capability: 1, availability: 1, successHistory: 0, recency: 0, complexity: 0 },
  }), /weights must sum to 1/);
});

test('success history is clamped to a safe range', () => {
  const result = computeScore(
    { ...baseSpecialist, successHistory: { total: 2, successes: 10 } },
    baseTask
  );
  assert.equal(result.breakdown.successHistory, 1);
});
