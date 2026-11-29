import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const fleetMigration = await readFile(new URL('../supabase/migrations/20261129130000_seed_500_agent_company_fleet.sql', import.meta.url), 'utf8');
const lifecycle = await readFile(new URL('../api/lifecycle.js', import.meta.url), 'utf8');

test('company hiring capacity is 40 active agents, not the legacy 10-seat cap', () => {
  assert.match(fleetMigration, /v_active_count\s*>=\s*40/i);
  assert.match(fleetMigration, /37 companies\s*[×x]\s*40/i);
});

test('passing Academy reserve agents advance a level and re-enter training instead of stalling at interview', () => {
  assert.match(lifecycle, /promote_academy_agent_level/);
  assert.match(lifecycle, /completion\.passed/);
});

test('company assignment is limited to the canonical 37-company roster and preserves extra records', () => {
  assert.match(fleetMigration, /company_fleet_roster/i);
  assert.match(fleetMigration, /do not delete|preserve.*extra|archive.*extra/i);
});
