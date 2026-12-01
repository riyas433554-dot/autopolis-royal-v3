import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const fleetMigration = await readFile(new URL('../supabase/migrations/20261129160000_academy_37_company_40_fleet.sql', import.meta.url), 'utf8');
const lifecycle = await readFile(new URL('../api/lifecycle.js', import.meta.url), 'utf8');
const workflow = await readFile(new URL('../.github/workflows/academy-training-worker.yml', import.meta.url), 'utf8');

test('company fleet roster targets exactly 37 companies with 40 seats: 10 production and 30 specialist', () => {
  assert.match(fleetMigration, /target_agents=40/i);
  assert.match(fleetMigration, /case when c\.id between 1 and 37 then 10 else 0 end/i);
  assert.match(fleetMigration, /case when c\.id between 1 and 37 then 30 else 0 end/i);
  assert.match(fleetMigration, /c\.id between 1 and 37/i);
});

test('company hiring is capped at 40 and blocked until review is ready', () => {
  assert.match(fleetMigration, /v_active_count\s*>=\s*40/i);
  assert.match(fleetMigration, /v_review_status is distinct from 'ready'/i);
});

test('passing candidates either hire or advance into another evidence-backed Academy level', () => {
  assert.match(lifecycle, /promote_academy_agent_level/);
  assert.match(fleetMigration, /submission[\s\S]*evaluation/i);
  assert.match(fleetMigration, /Hiring requires passed practical submission and evaluation evidence/i);
  assert.match(fleetMigration, /training_level=v_next_level/i);
});

test('surplus identities and previous company memberships are archived, not deleted', () => {
  assert.match(fleetMigration, /agent_fleet_transition_backup/i);
  assert.match(fleetMigration, /company_worker_returned_to_academy/i);
  assert.match(fleetMigration, /ACAD-RES-2026-1501.*ACAD-RES-2026-1516/s);
  assert.doesNotMatch(fleetMigration, /\bdelete\s+from\s+public\.(agents|company_members|agent_lifecycle_profiles)/i);
});

test('the 1,480 company candidates and 520 Academy reserve are assigned deterministically', () => {
  assert.match(fleetMigration, /where ap\.rn<=1480/i);
  assert.match(fleetMigration, /Academy reserve.*daily new practical curriculum/i);
  assert.match(fleetMigration, /target_capacity=2000/i);
});

test('Academy worker treats evidence-backed level promotion as a successful pass', () => {
  assert.match(workflow, /\.promotion\.ok == true/);
  assert.match(workflow, /advanced to the next Academy level/);
});

test('fleet SQL migration has balanced named DO-block delimiters and a transaction', () => {
  assert.equal((fleetMigration.match(/do \$fleet\$/g) || []).length, 2);
  assert.equal((fleetMigration.match(/end \$fleet\$;/g) || []).length, 3);
  assert.match(fleetMigration, /^begin;/m);
  assert.match(fleetMigration, /commit;\s*$/);
});

test('Academy scheduler is bounded and cannot run unless free-only is confirmed', () => {
  assert.match(workflow, /cron: "\*\/30 \* \* \* \*"/);
  assert.match(workflow, /inputs\.free_only == true/);
  assert.match(workflow, /vars\.AUTOPOLIS_ACADEMY_FREE_ONLY == 'true'/);
  assert.match(workflow, /Run one free-only Academy practical/);
  assert.doesNotMatch(workflow, /for slot in 1 2 3 4/);
  assert.match(lifecycle, /getLlmConfig\(\{ academyFreeOnly: true \}\)/);
  assert.match(lifecycle, /const evaluatorModel = config\.model/);
});
