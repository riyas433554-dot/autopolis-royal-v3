import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const membersApi = await readFile(new URL('../api/members.js', import.meta.url), 'utf8');
const companyUi = await readFile(new URL('../src/pages/Economy.tsx', import.meta.url), 'utf8');
const fleetMigration = await readFile(new URL('../supabase/migrations/20261129160000_academy_37_company_40_fleet.sql', import.meta.url), 'utf8');

test('manual roster activation uses an atomic RPC with lifecycle and company readiness gates', () => {
  assert.match(membersApi, /set_company_member_active/);
  assert.match(fleetMigration, /v_profile\.lifecycle_status<>'company'/);
  assert.match(fleetMigration, /v_profile\.company_id is distinct from v_member\.company_id/);
  assert.match(fleetMigration, /v_review_status is distinct from 'ready'/);
  assert.match(fleetMigration, /v_company_active>=40/);
  assert.match(fleetMigration, /v_global_active>=v_active_limit/);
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
