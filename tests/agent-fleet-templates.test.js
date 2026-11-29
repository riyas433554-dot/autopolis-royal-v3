import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(new URL('../supabase/migrations/20261129000200_agent_fleet_templates_and_capacity.sql', import.meta.url), 'utf8');
const lifecycle = await readFile(new URL('../api/lifecycle.js', import.meta.url), 'utf8');
const agentRun = await readFile(new URL('../api/agent-run.js', import.meta.url), 'utf8');
const taskRunner = await readFile(new URL('../task-runner.js', import.meta.url), 'utf8');
const server = await readFile(new URL('../server.js', import.meta.url), 'utf8');

test('fleet migration models reusable role templates separately from agent instances', () => {
  assert.match(migration, /create table if not exists public\.agent_role_templates/i);
  assert.match(migration, /role_template_id bigint/i);
  assert.match(migration, /create table if not exists public\.agent_fleet_memberships/i);
  assert.match(migration, /pool_status in \('active', 'reserve', 'training', 'bench', 'inactive'\)/i);
  assert.match(migration, /target_capacity integer not null default 100/i);
  assert.match(migration, /on conflict \(agent_id\) do update/i);
});

test('Academy runtime resolves linked role template and verifies pinned ECC source', () => {
  assert.match(lifecycle, /from\('agent_role_templates'\)/);
  assert.match(lifecycle, /profile\.role_template_id/);
  assert.match(lifecycle, /source\.source_blob_sha/);
  assert.match(lifecycle, /gitBlobSha\(instructions\) !== entry\.blob_sha/);
  assert.match(lifecycle, /Pinned ECC role SHA verification failed/);
});

test('execution runner only schedules active fleet members after roster migration', () => {
  assert.match(agentRun, /from\('agent_fleet_memberships'\)/);
  assert.match(agentRun, /activeFleetIds\.has\(Number\(profile\.agent_id\)\)/);
});

test('failed task can promote one trained reserve and requeue once', () => {
  assert.match(agentRun, /rpc\('promote_agent_reserve'/);
  assert.match(agentRun, /taskAttemptCount < 1/);
  assert.match(agentRun, /requeued_for_replacement: true/);
});

test('task runner concurrency is configurable and capped at eight', () => {
  assert.match(server, /AUTOPOLIS_TASK_CONCURRENCY/);
  assert.match(taskRunner, /Math\.min\(8,/);
});

test('fleet replacement is constrained to the same company or city-staff pool', () => {
  assert.match(migration, /p_company_id integer default null/);
  assert.match(migration, /rp\.company_id = p_company_id/);
  assert.match(migration, /rp\.lifecycle_status = 'city_staff'/);
  assert.match(migration, /for update of fm skip locked/i);
});

test('lifecycle sync maintains global active capacity and trained reserve mapping', () => {
  assert.match(migration, /v_active_limit := greatest\(1, v_target - ceil\(v_target \* v_reserve_percent \/ 100\.0\)/);
  assert.match(migration, /new\.lifecycle_status in \('city_staff', 'company'\)/);
  assert.match(migration, /when p\.lifecycle_status = 'graduated' then 'reserve'/);
  assert.match(migration, /after insert or update of lifecycle_status, role_template_id, assigned_building_slug/i);
});

test('parallel runner immediately retries expected claim contention', () => {
  assert.match(taskRunner, /response\.status !== 409/);
  assert.match(taskRunner, /attempt < 3/);
});
