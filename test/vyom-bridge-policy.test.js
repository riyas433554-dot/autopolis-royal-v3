import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isBridgeAuthorized, validateBridgeTask, validateVyomBridgeAction, isVyomEligibleTask, isVyomBacklogVisibleTask, buildAutopolisScopeAudit, buildVyomScopeTaskDrafts, isArtifactFromCurrentAttempt } from '../api/vyom-bridge-policy.js';

test('bridge auth rejects missing configuration and wrong tokens', () => {
  const token = 's'.repeat(40);
  assert.equal(isBridgeAuthorized('Bearer ' + token, ''), false);
  assert.equal(isBridgeAuthorized('', token), false);
  assert.equal(isBridgeAuthorized('Bearer wrong', token), false);
  assert.equal(isBridgeAuthorized('Bearer ' + token, token), true);
});

test('bridge task input requires a bounded title', () => {
  assert.throws(() => validateBridgeTask({ title: '' }), /title/);
  assert.throws(() => validateBridgeTask({ title: 'x'.repeat(161) }), /160/);
});

test('bridge task input strips privileged fields and applies safe defaults', () => {
  const task = validateBridgeTask({
    title: 'Fix Autopolis build',
    description: 'Inspect failing build',
    priority: 'high',
    deliverable_type: 'code',
    company_id: 999,
    assigned_agent_id: 12,
    youtube_account_id: 'private-account',
    status: 'done',
    team_id: 'attacker-team',
  });
  assert.deepEqual(task, {
    title: 'Fix Autopolis build',
    description: 'Inspect failing build',
    priority: 'high',
    deliverable_type: 'code',
  });
});

test('bridge task input rejects unknown deliverable types and clamps text', () => {
  assert.throws(() => validateBridgeTask({ title: 'Task', deliverable_type: 'admin' }), /deliverable_type/);
  const task = validateBridgeTask({ title: 'Task', description: 'x'.repeat(13000) });
  assert.equal(task.description.length, 12000);
  assert.equal(task.priority, 'medium');
  assert.equal(task.deliverable_type, 'code');
});


test('Vyom lifecycle action validation accepts only a bounded source task ID for claim', () => {
  const lease = '123e4567-e89b-42d3-a456-426614174000';
  const revision = '323e4567-e89b-42d3-a456-426614174000';
  assert.deepEqual(validateVyomBridgeAction({ action: 'claim', task_id: 42, lease_token: lease, source_revision: revision, company_id: 16, team_id: 'attacker' }), {
    action: 'claim',
    task_id: 42,
    lease_token: lease,
    source_revision: revision,
  });
  assert.throws(() => validateVyomBridgeAction({ action: 'claim', task_id: 0, lease_token: lease }), /task_id/);
  assert.throws(() => validateVyomBridgeAction({ action: 'claim', task_id: '42', lease_token: lease }), /task_id/);
  assert.throws(() => validateVyomBridgeAction({ action: 'claim', task_id: 42, source_revision: revision }), /lease/);
  assert.throws(() => validateVyomBridgeAction({ action: 'claim', task_id: 42, lease_token: lease, source_revision: 'yesterday' }), /source_revision/);
});

test('Vyom heartbeat and release require a valid lease token and bounded progress/reason', () => {
  const lease = '123e4567-e89b-42d3-a456-426614174000';
  assert.deepEqual(validateVyomBridgeAction({ action: 'heartbeat', task_id: 42, lease_token: lease, progress: 45 }), {
    action: 'heartbeat', task_id: 42, lease_token: lease, progress: 45,
  });
  assert.throws(() => validateVyomBridgeAction({ action: 'heartbeat', task_id: 42, lease_token: 'bad', progress: 45 }), /lease/);
  assert.throws(() => validateVyomBridgeAction({ action: 'heartbeat', task_id: 42, lease_token: lease, progress: 100 }), /progress/);
  assert.deepEqual(validateVyomBridgeAction({ action: 'release', task_id: 42, lease_token: lease, reason: 'Missing repository permission' }), {
    action: 'release', task_id: 42, lease_token: lease, reason: 'Missing repository permission',
  });
});

test('Vyom repository writes reject unsafe paths and oversized content', () => {
  const lease = '123e4567-e89b-42d3-a456-426614174000';
  assert.deepEqual(validateVyomBridgeAction({
    action: 'write_repository_file', task_id: 42, lease_token: lease,
    path: 'api/repair.js', content: 'export const fixed = true;', message: 'fix: repair task',
  }), {
    action: 'write_repository_file', task_id: 42, lease_token: lease,
    path: 'api/repair.js', content: 'export const fixed = true;', message: 'fix: repair task',
  });
  assert.throws(() => validateVyomBridgeAction({
    action: 'write_repository_file', task_id: 42, lease_token: lease,
    path: '../.env', content: 'secret', message: 'fix',
  }), /path/);
  assert.throws(() => validateVyomBridgeAction({
    action: 'write_repository_file', task_id: 42, lease_token: lease,
    path: 'api/repair.js', content: 'x'.repeat(100001), message: 'fix',
  }), /content/);
});

test('Vyom artifact writes require a safe relative path and non-empty bounded text', () => {
  const lease = '123e4567-e89b-42d3-a456-426614174000';
  assert.deepEqual(validateVyomBridgeAction({
    action: 'write_artifact_file', task_id: 42, lease_token: lease,
    path: 'deliverable/report.md', content: '# Verified report',
  }), {
    action: 'write_artifact_file', task_id: 42, lease_token: lease,
    path: 'deliverable/report.md', content: '# Verified report',
  });
  assert.throws(() => validateVyomBridgeAction({
    action: 'write_artifact_file', task_id: 42, lease_token: lease,
    path: '.env', content: 'bad',
  }), /path/);
  assert.throws(() => validateVyomBridgeAction({
    action: 'write_artifact_file', task_id: 42, lease_token: lease,
    path: 'report.md', content: '',
  }), /content/);
});

test('Vyom complete requires server-issued verification evidence ID', () => {
  const lease = '123e4567-e89b-42d3-a456-426614174000';
  const verification = '223e4567-e89b-42d3-a456-426614174000';
  assert.deepEqual(validateVyomBridgeAction({
    action: 'complete', task_id: 42, lease_token: lease, verification_id: verification,
  }), {
    action: 'complete', task_id: 42, lease_token: lease, verification_id: verification,
    result: 'Completed by Vyom with verified evidence',
  });
  assert.throws(() => validateVyomBridgeAction({
    action: 'complete', task_id: 42, lease_token: lease, verification_id: 'fake',
  }), /verification/);
  assert.throws(() => validateVyomBridgeAction({ action: 'invent', task_id: 42, lease_token: lease }), /action/);
});


test('Vyom repository inspection is lease-bound and bounded', () => {
  const lease = '123e4567-e89b-42d3-a456-426614174000';
  assert.deepEqual(validateVyomBridgeAction({
    action: 'list_repository_files', task_id: 42, lease_token: lease, path: 'api', max_entries: 40,
  }), { action: 'list_repository_files', task_id: 42, lease_token: lease, path: 'api', max_entries: 40 });
  assert.deepEqual(validateVyomBridgeAction({
    action: 'read_repository_file', task_id: 42, lease_token: lease, path: 'api/tasks.js', start_line: 10, max_lines: 50,
  }), { action: 'read_repository_file', task_id: 42, lease_token: lease, path: 'api/tasks.js', start_line: 10, max_lines: 50 });
  assert.throws(() => validateVyomBridgeAction({
    action: 'read_repository_file', task_id: 42, lease_token: lease, path: '../secrets', start_line: 1, max_lines: 50,
  }), /path/);
  assert.throws(() => validateVyomBridgeAction({
    action: 'list_repository_files', task_id: 42, lease_token: lease, path: '', max_entries: 1000,
  }), /max_entries/);
});

test('Vyom verification requires explicit bounded passing checks', () => {
  const lease = '123e4567-e89b-42d3-a456-426614174000';
  const evidence = { passed: true, checks: [{ name: 'artifact review', passed: true, details: 'Independent review passed' }], artifacts: [{ path: 'deliverables/report.md', sha256: 'a'.repeat(64) }] };
  assert.deepEqual(validateVyomBridgeAction({
    action: 'verify', task_id: 42, lease_token: lease, evidence,
  }), { action: 'verify', task_id: 42, lease_token: lease, evidence });
  assert.throws(() => validateVyomBridgeAction({
    action: 'verify', task_id: 42, lease_token: lease, evidence: { passed: true, checks: [] },
  }), /checks/);
  assert.throws(() => validateVyomBridgeAction({
    action: 'verify', task_id: 42, lease_token: lease,
    evidence: { passed: true, checks: [{ name: 'test', passed: false }], artifacts: [{ path: 'deliverables/report.md' }] },
  }), /pass/);
  assert.throws(() => validateVyomBridgeAction({
    action: 'verify', task_id: 42, lease_token: lease,
    evidence: { passed: true, checks: [{ name: 'review', passed: true }] },
  }), /draft pull request or at least one private artifact/);
  assert.throws(() => validateVyomBridgeAction({
    action: 'verify', task_id: 42, lease_token: lease,
    evidence: { passed: true, checks: [{ name: 'review', passed: true }], artifacts: [] },
  }), /1 to 20 artifacts/);
});


test('Vyom mission eligibility includes every company/team scope and does not depend on Factory assignment', () => {
  assert.equal(isVyomEligibleTask({ id: 42, status: 'queued', assigned_agent_id: null, company_id: 14, team_id: 'f22f48dd-2085-4260-9b0e-cdedc11ef20b' }), true);
  assert.equal(isVyomEligibleTask({ id: 43, status: 'queued', assigned_agent_id: null, company_id: 16, team_id: 'f22f48dd-2085-4260-9b0e-cdedc11ef20b' }), true);
  assert.equal(isVyomEligibleTask({ id: 47, status: 'queued', assigned_agent_id: null, company_id: 5, team_id: 'f22f48dd-2085-4260-9b0e-cdedc11ef20b' }), true);
  assert.equal(isVyomEligibleTask({ id: 44, status: 'queued', assigned_agent_id: null, company_id: 14, team_id: '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9' }), true);
  assert.equal(isVyomEligibleTask({ id: 45, status: 'queued', assigned_agent_id: 99, company_id: 14, team_id: 'f22f48dd-2085-4260-9b0e-cdedc11ef20b' }), true);
  assert.equal(isVyomEligibleTask({ id: 46, status: 'running', assigned_agent_id: null, company_id: 14 }), false);
});


test('Vyom backlog listing shows all nonterminal company/team tasks; only terminal and superseded tasks are hidden', () => {
  assert.equal(isVyomBacklogVisibleTask({ id: 42, status: 'queued', company_id: 14 }), true);
  assert.equal(isVyomBacklogVisibleTask({ id: 43, status: 'awaiting_preview', company_id: 50 }), true);
  assert.equal(isVyomBacklogVisibleTask({ id: 44, status: 'queued', company_id: null }), true);
  assert.equal(isVyomBacklogVisibleTask({ id: 45, status: 'queued', company_id: 5 }), true);
  assert.equal(isVyomBacklogVisibleTask({ id: 46, status: 'queued', company_id: 16 }), true);
  assert.equal(isVyomBacklogVisibleTask({ id: 47, status: 'queued', team_id: '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9' }), true);
  assert.equal(isVyomBacklogVisibleTask({ id: 48, status: 'error', company_id: 14, error: 'Superseded by retry task #52' }), false);
  assert.equal(isVyomBacklogVisibleTask({ id: 49, status: 'blocked', company_id: 14 }), true);
  assert.equal(isVyomBacklogVisibleTask({ id: 50, status: 'running', company_id: 14 }), true);
  assert.equal(isVyomBacklogVisibleTask({ id: 51, status: 'in_progress', company_id: 14 }), true);
  assert.equal(isVyomBacklogVisibleTask({ id: 52, status: 'completed', company_id: 14 }), false);
  assert.equal(isVyomBacklogVisibleTask({ id: 53, status: 'done', company_id: 14 }), false);
});

test('Vyom may claim queued/error tasks regardless of previous Factory assignment state', () => {
  const base = { id: 42, company_id: 14, team_id: null, status: 'queued', assigned_agent_id: null };
  assert.equal(isVyomEligibleTask(base), true);
  assert.equal(isVyomEligibleTask({ ...base, status: 'error', assigned_agent_id: 86, assigned_agent: { status: 'error' } }), true);
  assert.equal(isVyomEligibleTask({ ...base, status: 'error', assigned_agent_id: 81, assigned_agent: { status: 'idle' } }), true);
  assert.equal(isVyomEligibleTask({ ...base, status: 'error', assigned_agent_id: 86, assigned_agent: { status: 'running' } }), true);
  assert.equal(isVyomEligibleTask({ ...base, status: 'queued', assigned_agent_id: 86, assigned_agent: { status: 'error' } }), true);
  assert.equal(isVyomEligibleTask({ ...base, status: 'error', error: 'Superseded by retry task #23' }), false);
  assert.equal(isVyomEligibleTask({ ...base, status: 'blocked' }), false);
  assert.equal(isVyomEligibleTask({ ...base, company_id: 16 }), true);
});




test('artifact verification requires the exact lease token for the current task attempt', () => {
  const leaseToken = '123e4567-e89b-42d3-a456-426614174000';
  assert.equal(isArtifactFromCurrentAttempt({
    size_bytes: 100,
    vyom_lease_token: leaseToken
  }, leaseToken), true);
  assert.equal(isArtifactFromCurrentAttempt({
    size_bytes: 100,
    vyom_lease_token: '223e4567-e89b-42d3-a456-426614174000'
  }, leaseToken), false);
  assert.equal(isArtifactFromCurrentAttempt({
    size_bytes: 100
  }, leaseToken), false);
  assert.equal(isArtifactFromCurrentAttempt({
    size_bytes: 0,
    vyom_lease_token: leaseToken
  }, leaseToken), false);
});

test('scope task generation creates one idempotent code task per active company without excluding any company', () => {
  const companies = [
    { id: 14, name: 'Anime Studio', industry: 'Animation', building_slug: 'anime' },
    { id: 16, name: 'Vyom Construction', industry: 'Construction', building_slug: 'vyom-construction' },
    { id: 18, name: 'Royal Palace HQ', industry: 'City operations', building_slug: 'royal-palace-hq' },
    { id: 50, name: 'Product Lab', industry: 'Product', building_slug: 'product-lab' },
    { id: 51, name: 'Out of scope', industry: 'Other', building_slug: 'other' }
  ];

  const tasks = buildVyomScopeTaskDrafts(companies);

  assert.deepEqual(tasks.map(item => item.company_id), [14, 16, 18, 50, 18]);
  assert.equal(new Set(tasks.map(item => item.scope_key)).size, tasks.length);
  assert.equal(tasks[0].scope_key, 'autopolis-royal-v3:company:14:baseline-v1');
  assert.equal(tasks[0].deliverable_type, 'code');
  assert.equal(tasks[0].priority, 'high');
  assert.match(tasks[0].description, /explicitly mapped company repository/);
  assert.match(tasks[0].description, /draft pull request/);
  assert.match(tasks[0].description, /never apply migrations/);
  const citywide = tasks.find(item => item.scope_key === 'autopolis-royal-v3:company:18:citywide-db-v1');
  assert.ok(citywide);
  assert.equal(citywide.deliverable_type, 'code');
  assert.match(citywide.description, /2,000 completed Academy training cycles/);
  assert.match(citywide.description, /never apply migrations/i);
});

test('read-only Autopolis scope audit identifies master-plan gaps without mutating data', () => {
  const companies = Array.from({ length: 50 }, (_, index) => ({ id: index + 1, name: 'Company ' + (index + 1) }));
  const buildings = Array.from({ length: 51 }, (_, index) => ({ id: index + 1, status: index === 50 ? 'maintenance' : 'operational' }));
  const audit = buildAutopolisScopeAudit({
    companies,
    buildings,
    agents: [{ id: 1, status: 'idle', building_slug: 'tower-a' }, { id: 2, status: 'error', building_slug: 'tower-b' }],
    roleTemplates: [{ id: 1, source_agent_key: null }, { id: 2, source_agent_key: 'agent-2' }],
    fleetMemberships: [
      { agent_id: 1, role_template_id: null, assigned_building_slug: 'tower-x', pool_status: 'bench' },
      { agent_id: 2, role_template_id: 2, assigned_building_slug: 'tower-b', pool_status: 'active' }
    ],
    lifecycleProfiles: [{ agent_id: 1, source_agent_key: null, role_template_id: null, assigned_building_slug: null, lifecycle_status: 'academy' }],
    trainingCycles: [{ status: 'enrolled' }, { status: 'completed' }],
    companyMembers: [{ company_id: 14, is_active: true }, { company_id: 14, is_active: true }],
    tasks: [{ id: 1, company_id: 14, status: 'done' }, { id: 2, company_id: 16, status: 'error' }],
    missingRepositoryCompanyIds: [14, 15],
    activeTeamIds: ['team-a', 'team-b'],
    missingRepositoryTeamIds: ['team-b'],
    fleetConfig: { target_capacity: 650 }
  });

  assert.equal(audit.expected.active_companies, 37);
  assert.equal(audit.actual.companies.active_scope, 37);
  assert.equal(audit.actual.companies.legacy_demo, 13);
  assert.equal(audit.actual.role_templates.missing_source_agent_key, 1);
  assert.equal(audit.actual.fleet_memberships.missing_role_template, 1);
  assert.equal(audit.actual.fleet_memberships.building_mismatch, 1);
  assert.equal(audit.actual.lifecycle_profiles.missing_source_agent_key, 1);
  assert.equal(audit.actual.academy.completed, 1);
  assert.equal(audit.actual.staffing.active_company_memberships, 2);
  assert.equal(audit.missing_repository_company_ids.length, 2);
  assert.deepEqual(audit.active_team_ids, ['team-a', 'team-b']);
  assert.deepEqual(audit.missing_repository_team_ids, ['team-b']);
  assert.ok(audit.findings.some(item => item.key === 'company_staffing' && item.gap === 1478));
  assert.ok(audit.findings.some(item => item.key === 'company_task_coverage' && item.gap === 35));
  assert.ok(audit.findings.some(item => item.key === 'reserve_pool_alignment' && item.gap === 519));
  assert.ok(audit.findings.some(item => item.key === 'fleet_capacity_configuration' && item.gap === 1350));
});

test('audit and idempotent scope task generation actions do not require a task ID or lease', () => {
  assert.deepEqual(validateVyomBridgeAction({ action: 'audit_scope' }), { action: 'audit_scope' });
  assert.deepEqual(validateVyomBridgeAction({ action: 'ensure_scope_tasks' }), { action: 'ensure_scope_tasks' });
});

test('Vyom lifecycle migration has balanced function bodies and source-revision guards', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261209000100_vyom_external_task_lifecycle.sql', import.meta.url), 'utf8');
  const count = marker => sql.split(marker).length - 1;
  const dollar = String.fromCharCode(36);
  const delimiter = dollar + dollar;
  const taggedDelimiter = dollar + 'vyom' + dollar;

  assert.equal(count('create or replace function '), 11);
  assert.equal(count('language plpgsql'), 11);
  assert.equal(count('as ' + delimiter), 7);
  assert.equal(count(delimiter + ';'), 7);
  assert.equal(count(delimiter), 14);
  assert.equal(count('as ' + taggedDelimiter), 1);
  const legacyArtifactDelimiter = dollar + 'legacy_artifact' + dollar;
  const vyomArtifactDelimiter = dollar + 'vyom_artifact' + dollar;
  assert.equal(count('as ' + legacyArtifactDelimiter), 1);
  assert.equal(count(legacyArtifactDelimiter + ';'), 1);
  assert.equal(count('as ' + vyomArtifactDelimiter), 1);
  assert.equal(count(vyomArtifactDelimiter + ';'), 1);
  assert.equal(sql.includes('write_vyom_artifact_file'), true);
  assert.equal(sql.includes('vyom_lease_token'), true);
  assert.equal(count(taggedDelimiter + ';'), 1);
  assert.equal(count(taggedDelimiter), 2);
  assert.equal(count('as ' + (dollar + 'scope' + dollar)), 1);
  assert.equal(count((dollar + 'scope' + dollar) + ';'), 1);
  assert.equal(count(dollar + 'scope' + dollar), 2);
  assert.equal(sql.includes('vyom_scope_key'), true);
  assert.equal(sql.includes('ensure_vyom_scope_tasks'), true);
  assert.equal(sql.includes('citywide-db-v1'), true);
  assert.equal(sql.includes('end ' + dollar + ';'), false);
  assert.equal(sql.includes('vyom_claimed_revision = vyom_source_revision'), true);
  assert.equal(sql.includes('vyom_previous_assigned_agent_id'), true);
  assert.equal(sql.includes("t.status not in ('queued', 'error')"), true);
  assert.equal(sql.includes('coalesce(t.vyom_attempts, 0) >= 5'), true);
  assert.equal(sql.includes('add column if not exists vyom_last_progress integer not null default 0'), true);
  assert.equal(sql.includes("where status in ('running', 'in_progress', 'executing')"), true);
  assert.equal(sql.includes('updated_at'), true);
  assert.equal(sql.includes('revoke all on function public.complete_vyom_task'), true);
});
