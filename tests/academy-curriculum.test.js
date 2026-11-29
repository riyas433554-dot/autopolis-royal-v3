import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAcademyAssignment } from '../api/academy-curriculum.js';

const agent = { name: 'Academy Test Agent', role: 'QA Engineer' };
const profile = { training_level: 3 };

test('each training cycle receives a different practical challenge', () => {
  const first = buildAcademyAssignment(agent, profile, { track: 'strict_level_3', cycle_number: 1 });
  const second = buildAcademyAssignment(agent, profile, { track: 'strict_level_3', cycle_number: 2 });
  assert.notEqual(first, second);
});

test('advanced level requires reproducible tests, edge cases and evidence', () => {
  const assignment = buildAcademyAssignment(agent, profile, { track: 'strict_level_3', cycle_number: 1 });
  assert.match(assignment, /edge case/i);
  assert.match(assignment, /reproducible test/i);
  assert.match(assignment, /evidence/i);
});

test('invalid levels or cycle numbers fail closed', () => {
  assert.throws(() => buildAcademyAssignment(agent, { training_level: -1 }, { cycle_number: 1 }));
  assert.throws(() => buildAcademyAssignment(agent, profile, { cycle_number: 0 }));
});
