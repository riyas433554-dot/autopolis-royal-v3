import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const membersApi = await readFile(new URL('../api/members.js', import.meta.url), 'utf8');
const companyUi = await readFile(new URL('../src/pages/Economy.tsx', import.meta.url), 'utf8');

test('manual roster activation requires a lifecycle-qualified agent and ready company', () => {
  assert.match(membersApi, /lifecycle_status !== 'company'/);
  assert.match(membersApi, /Number\(profile\.company_id\) !== Number\(member\.company_id\)/);
  assert.match(membersApi, /review\.review_status !== 'ready'/);
});

test('company roster activation cap and UI agree on 40 seats', () => {
  assert.match(membersApi, /COMPANY_ACTIVE_LIMIT = 40/);
  assert.match(membersApi, /actives\.length >= COMPANY_ACTIVE_LIMIT/);
  assert.match(companyUi, /act\.length >= 40/);
  assert.match(companyUi, /\{act\.length\}\/40 ACTIVE/);
});

test('deleting a roster member archives by deactivation and does not delete history', () => {
  assert.match(membersApi, /req\.method === 'DELETE'[\s\S]*?update\(\{ is_active: false \}\)/);
  assert.doesNotMatch(membersApi, /\.delete\(\)/);
});

test('adding a roster candidate does not publish a false new-hire announcement', () => {
  assert.match(membersApi, /Candidate remains inactive until Academy practical qualification/);
  assert.doesNotMatch(membersApi, /New hire in the city!/);
  assert.match(companyUi, /Activation requires a passed Academy practical and a ready company review/);
});
