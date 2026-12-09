import supabase from './db-client.js';
import { isBridgeAuthorized, validateVyomBridgeAction, isVyomEligibleTask, isVyomBacklogVisibleTask, buildAutopolisScopeAudit, buildVyomScopeTaskDrafts, isArtifactFromCurrentAttempt } from './vyom-bridge-policy.js';
import {
  getTeamRepository,
  ensureTeamRepositoryBranch,
  listRepositoryFiles,
  readRepositoryFile,
  isAllowedRepositoryWritePath,
  writeTeamRepositoryFile,
  openTeamRepositoryPullRequest,
  verifyTeamRepositoryPullRequest,
} from './repository-access.js';
import { normalizeArtifactPath, artifactMimeType, validateArtifactContent } from './artifact-utils.js';

const TASK_FIELDS = 'id,title,description,status,progress,priority,deliverable_type,agent_name,building_slug,company_id,team_id,assigned_agent_id,parent_task_id,created_at,started_at,completed_at,error,attempts,vyom_attempts,vyom_last_progress,vyom_source_revision';

function unauthorized(res) {
  return res.status(401).json({ error: 'Unauthorized bridge request' });
}

function fail(res, status, error) {
  return res.status(status).json({ error });
}

async function activeTask(taskId, leaseToken, now = new Date()) {
  const { data, error } = await supabase.from('tasks')
    .select(TASK_FIELDS + ',lease_token,lease_expires_at,vyom_claimed_revision')
    .eq('id', taskId)
    .eq('status', 'running')
    .eq('agent_name', 'Vyom')
    .eq('lease_token', leaseToken)
    .maybeSingle();
  if (error) throw error;
  const expiry = Date.parse(data?.lease_expires_at || '');
  const currentRevision = String(data?.vyom_source_revision || '');
  const claimedRevision = String(data?.vyom_claimed_revision || '');
  if (!data || data.claimed_agent_id != null || !Number.isFinite(expiry) || expiry <= now.getTime() ||
      !currentRevision || claimedRevision !== currentRevision) {
    const error = new Error('Vyom task lease is missing, expired or no longer owned');
    error.statusCode = 409;
    error.code = 'vyom_lease_invalid';
    throw error;
  }
  return data;
}

function repositoryScope(task) {
  if (task?.team_id) return String(task.team_id);
  if (task?.company_id != null && Number.isSafeInteger(Number(task.company_id)) && Number(task.company_id) > 0) {
    return 'company-' + Number(task.company_id);
  }
  return null;
}

function requireRepositoryBinding(scopeId, companyId = null) {
  if (!scopeId || !getTeamRepository(scopeId, companyId)) {
    const error = new Error('AUTOPOLIS_VYOM_REPOSITORY_MAP has no approved repository binding for this task');
    error.statusCode = 503;
    error.code = 'autopolis_vyom_repository_binding_missing';
    throw error;
  }
  return scopeId;
}

function githubToken() {
  const token = String(process.env.AUTOPOLIS_VYOM_GITHUB_TOKEN || '').trim();
  if (!token) {
    const error = new Error('AUTOPOLIS_VYOM_GITHUB_TOKEN is required for Vyom repository writes');
    error.statusCode = 503;
    error.code = 'autopolis_vyom_github_token_missing';
    throw error;
  }
  return token;
}


async function selectAuditRows(table, fields) {
  const { data, error } = await supabase.from(table).select(fields).range(0, 4999);
  if (error) throw error;
  return Array.isArray(data) ? data : [];
}

async function auditScope() {
  const [
    buildings, companies, agents, roleTemplates, fleetMemberships,
    lifecycleProfiles, trainingCycles, companyMembers, tasks, fleetConfigRows, teams
  ] = await Promise.all([
    selectAuditRows('buildings', 'id,status'),
    selectAuditRows('companies', 'id,name'),
    selectAuditRows('agents', 'id,status,building_slug'),
    selectAuditRows('agent_role_templates', 'id,source_agent_key'),
    selectAuditRows('agent_fleet_memberships', 'agent_id,role_template_id,assigned_building_slug,pool_status'),
    selectAuditRows('agent_lifecycle_profiles', 'agent_id,source_agent_key,role_template_id,assigned_building_slug,lifecycle_status'),
    selectAuditRows('agent_training_cycles', 'status'),
    selectAuditRows('company_members', 'company_id,is_active'),
    selectAuditRows('tasks', 'id,status,deliverable_type,company_id,error'),
    selectAuditRows('agent_fleet_config', 'target_capacity,reserve_floor_percent,max_parallel_jobs'),
    selectAuditRows('agent_teams', 'id,company_id,name')
  ]);
  const activeCompanyIds = companies
    .filter(company => Number(company.id) >= 14 && Number(company.id) <= 50)
    .map(company => Number(company.id));
  let repositoryMapValid = true;
  const missingRepositoryCompanyIds = [];
  const executionCompanyIds = new Set(activeCompanyIds);
  const activeTeams = teams.filter(team => executionCompanyIds.has(Number(team.company_id)));
  const missingRepositoryTeamIds = [];
  for (const companyId of activeCompanyIds) {
    try {
      if (!getTeamRepository('company-' + companyId)) missingRepositoryCompanyIds.push(companyId);
    } catch {
      repositoryMapValid = false;
      missingRepositoryCompanyIds.push(companyId);
    }
  }
  for (const team of activeTeams) {
    try {
      if (!getTeamRepository(String(team.id), Number(team.company_id))) missingRepositoryTeamIds.push(String(team.id));
    } catch {
      repositoryMapValid = false;
      missingRepositoryTeamIds.push(String(team.id));
    }
  }
  repositoryMapValid = repositoryMapValid &&
    missingRepositoryCompanyIds.length === 0 && missingRepositoryTeamIds.length === 0;
  const audit = buildAutopolisScopeAudit({
    buildings, companies, agents, roleTemplates, fleetMemberships, lifecycleProfiles,
    trainingCycles, companyMembers, tasks, fleetConfig: fleetConfigRows[0] || null,
    activeTeamIds: activeTeams.map(team => String(team.id)),
    missingRepositoryCompanyIds,
    missingRepositoryTeamIds
  });
  audit.actual.repository_map = {
    valid: repositoryMapValid,
    active_companies_total: activeCompanyIds.length,
    active_companies_mapped: activeCompanyIds.length - missingRepositoryCompanyIds.length,
    active_companies_missing: missingRepositoryCompanyIds.length,
    active_teams_total: activeTeams.length,
    active_teams_mapped: activeTeams.length - missingRepositoryTeamIds.length,
    active_teams_missing: missingRepositoryTeamIds.length
  };
  const configuration_requirements = missingRepositoryCompanyIds.length || missingRepositoryTeamIds.length
    ? [{
        key: 'AUTOPOLIS_VYOM_REPOSITORY_MAP',
        config_key: 'AUTOPOLIS_VYOM_REPOSITORY_MAP',
        title: 'Map all 37 active Autopolis master-scope companies and their teams to repositories',
        destination: 'Autopolis server and Hermes server',
        missing_company_ids: missingRepositoryCompanyIds,
        missing_team_ids: missingRepositoryTeamIds,
        instructions: 'Add explicit repository bindings for every active master-scope company ID 14–50, including company 16, and every execution team not covered by its parent company binding. Do not use an implicit shared-repository fallback.'
      }]
    : [];
  return { audit, configuration_requirements };
}

async function ensureScopeTasks() {
  const companies = await selectAuditRows('companies', 'id,name,industry,building_slug');
  const drafts = buildVyomScopeTaskDrafts(companies);
  if (!drafts.length) return { generated: 0, existing: 0, tasks: [] };
  const { data, error } = await supabase.rpc('ensure_vyom_scope_tasks', { p_items: drafts });
  if (error) {
    if (['42883', 'PGRST202', 'PGRST204'].includes(error.code)) {
      const missing = new Error('Vyom lifecycle migration is not installed');
      missing.statusCode = 503;
      missing.code = 'autopolis_vyom_lifecycle_not_migrated';
      throw missing;
    }
    throw error;
  }
  const tasks = Array.isArray(data?.tasks) ? data.tasks : [];
  return {
    generated: tasks.filter(item => item.created === true).length,
    existing: tasks.filter(item => item.created !== true).length,
    tasks
  };
}

async function listTasks(req, res) {
  const recovery = await supabase.rpc('recover_stale_vyom_tasks', { p_now: new Date().toISOString() });
  if (recovery.error && ['42883', 'PGRST202', 'PGRST204'].includes(recovery.error.code)) {
    const missing = new Error('Vyom lifecycle migration is not installed');
    missing.statusCode = 503;
    missing.code = 'autopolis_vyom_lifecycle_not_migrated';
    throw missing;
  }
  if (recovery.error) throw recovery.error;
  const [{ data: teams, error: teamError }, { data: companies, error: companyError }] = await Promise.all([
    supabase.from('agent_teams').select('id,company_id,name').not('company_id', 'is', null),
    supabase.from('companies').select('id,name'),
  ]);
  if (teamError) throw teamError;
  if (companyError) throw companyError;

  const requestedLimit = Number(req.query?.limit);
  const requestedOffset = Number(req.query?.offset);
  const limit = Number.isSafeInteger(requestedLimit) ? Math.min(500, Math.max(1, requestedLimit)) : 50;
  const offset = Number.isSafeInteger(requestedOffset) ? Math.min(5000, Math.max(0, requestedOffset)) : 0;
  const { data: rows, count, error: taskError } = await supabase.from('tasks')
    .select(TASK_FIELDS + ',assigned_agent:agents!tasks_assigned_agent_id_fkey(id,status)', { count: 'exact' })
    .not('status', 'in', '("done","completed","cancelled","archived")')
    .order('created_at', { ascending: true })
    .range(offset, offset + limit - 1);
  if (taskError) throw taskError;

  const companyNames = new Map((companies || []).map(company => [Number(company.id), company.name]));
  const teamNames = new Map((teams || []).map(team => [String(team.id), team.name]));
  const tasks = (rows || [])
    .filter(isVyomBacklogVisibleTask)
    .map(task => {
      const repository_scope = task.team_id
        ? String(task.team_id)
        : task.company_id != null
          ? 'company-' + Number(task.company_id)
          : null;
      let target_repository = null;
      let repository_binding_error = null;
      if (repository_scope) {
        try {
          target_repository = getTeamRepository(repository_scope, task.company_id);
        } catch (bindingError) {
          repository_binding_error = bindingError?.code || 'autopolis_vyom_repository_binding_missing';
        }
      }
      return {
        ...task,
        source_revision: task.vyom_source_revision || null,
        company_name: companyNames.get(Number(task.company_id)) || '',
        team_name: teamNames.get(String(task.team_id)) || '',
        repository_scope,
        target_repository,
        repository_binding_error,
      };
    });
  const total = Number.isSafeInteger(count) ? count : null;
  const nextOffset = total != null && offset + (rows || []).length < total && offset + (rows || []).length < 5000
    ? offset + (rows || []).length
    : null;
  const truncated = total != null && offset + (rows || []).length < total;
  return res.status(200).json({
    tasks,
    executor: 'Vyom',
    source_of_truth: 'Autopolis',
    recovered_stale_tasks: Number(recovery.data || 0),
    total,
    limit,
    offset,
    next_offset: nextOffset,
    truncated,
    page_limit_reached: truncated && nextOffset == null,
  });
}

async function runAction(action) {
  if (action.action === 'audit_scope') return auditScope();
  if (action.action === 'ensure_scope_tasks') return ensureScopeTasks();
  const now = new Date();
  if (action.action === 'claim') {
    const leaseToken = action.lease_token;
    const { data, error } = await supabase.rpc('claim_vyom_task', {
      p_task_id: action.task_id,
      p_lease_token: leaseToken,
      p_source_revision: action.source_revision,
      p_now: now.toISOString(),
    });
    if (error) {
      if (error.code === '42883' || error.code === 'PGRST202') {
        const missing = new Error('Vyom lifecycle migration is not installed');
        missing.statusCode = 503;
        missing.code = 'autopolis_vyom_lifecycle_not_migrated';
        throw missing;
      }
      throw error;
    }
    if (!data?.claimed) {
      const conflict = new Error('Source task is not eligible for Vyom claim');
      conflict.statusCode = 409;
      conflict.code = 'vyom_task_not_eligible';
      throw conflict;
    }
    return { claimed: true, task: data.task, lease_token: leaseToken };
  }

  if (action.action === 'heartbeat') {
    const { data, error } = await supabase.rpc('heartbeat_vyom_task', {
      p_task_id: action.task_id,
      p_lease_token: action.lease_token,
      p_progress: action.progress,
      p_now: now.toISOString(),
    });
    if (error) throw error;
    if (data !== true) {
      const conflict = new Error('Vyom lease expired or was replaced');
      conflict.statusCode = 409;
      conflict.code = 'vyom_lease_invalid';
      throw conflict;
    }
    return { ok: true, lease_expires_in_seconds: 600 };
  }

  if (action.action === 'release') {
    const { data, error } = await supabase.rpc('release_vyom_task', {
      p_task_id: action.task_id,
      p_lease_token: action.lease_token,
      p_reason: action.reason,
      p_now: now.toISOString(),
    });
    if (error) throw error;
    if (data !== true) {
      const conflict = new Error('Vyom lease expired or was replaced');
      conflict.statusCode = 409;
      conflict.code = 'vyom_lease_invalid';
      throw conflict;
    }
    return { ok: true, status: 'queued' };
  }

  if (action.action === 'complete') {
    const { data, error } = await supabase.rpc('complete_vyom_task', {
      p_task_id: action.task_id,
      p_lease_token: action.lease_token,
      p_verification_id: action.verification_id,
      p_result: action.result || 'Completed by Vyom with verified evidence',
      p_now: now.toISOString(),
    });
    if (error) throw error;
    if (data !== true) {
      const conflict = new Error('Verified evidence is missing or the Vyom lease is no longer active');
      conflict.statusCode = 409;
      conflict.code = 'vyom_completion_not_verified';
      throw conflict;
    }
    return { ok: true, status: 'done' };
  }

  if (action.action === 'verify') {
    const task = await activeTask(action.task_id, action.lease_token, now);
    const codeTypes = new Set(['app', 'website', 'automation', 'game', 'code']);
    let serverEvidence;
    if (codeTypes.has(String(task.deliverable_type || '').toLowerCase())) {
      const number = Number(action.evidence.pull_request?.number);
      const scopeId = requireRepositoryBinding(repositoryScope(task), task.company_id);
      if (!Number.isSafeInteger(number) || number <= 0) {
        const invalid = new Error('A scoped draft pull request is required for code-task verification');
        invalid.statusCode = 409;
        invalid.code = 'vyom_pull_request_evidence_required';
        throw invalid;
      }
      const github = await verifyTeamRepositoryPullRequest(scopeId, number, {
        token: githubToken(),
        companyId: task.company_id,
      });
      if (!github.verified) {
        const pending = new Error('Draft pull request CI is not verified: ' + github.reason);
        pending.statusCode = 409;
        pending.code = github.reason === 'checks_failed' ? 'vyom_pull_request_checks_failed' : 'vyom_pull_request_checks_pending';
        throw pending;
      }
      serverEvidence = { type: 'github_draft_pr_checks', ...github };
    } else {
      const expectedPaths = Array.isArray(action.evidence.artifacts)
        ? action.evidence.artifacts.map(item => item.path)
        : [];
      if (!expectedPaths.length) {
        const missing = new Error('Artifact verification must identify the exact private deliverable paths');
        missing.statusCode = 409;
        missing.code = 'vyom_artifact_evidence_missing';
        throw missing;
      }
      const { data: files, error: filesError } = await supabase.rpc('list_company_artifact_files_for_task', {
        p_task_id: task.id,
      });
      if (filesError) throw filesError;
      const artifacts = Array.isArray(files) ? files : [];
      const byPath = new Map(artifacts.map(item => [String(item.path || ''), item]));
      const expectedArtifacts = expectedPaths.map(path => byPath.get(path));
      const missingPaths = expectedPaths.filter((path, index) =>
        !isArtifactFromCurrentAttempt(expectedArtifacts[index], action.lease_token)
      );
      if (missingPaths.length) {
        const missing = new Error('One or more submitted private deliverable artifacts are missing or empty');
        missing.statusCode = 409;
        missing.code = 'vyom_artifact_evidence_missing';
        throw missing;
      }
      const totalBytes = expectedArtifacts.reduce((sum, item) => sum + Math.max(0, Number(item.size_bytes) || 0), 0);
      serverEvidence = {
        type: 'private_artifact_inventory',
        artifact_count: expectedArtifacts.length,
        total_bytes: totalBytes,
        paths: expectedPaths,
      };
    }
    const verifiedEvidence = { ...action.evidence, server_verification: serverEvidence };
    const { data, error } = await supabase.rpc('record_vyom_task_verification', {
      p_task_id: action.task_id,
      p_lease_token: action.lease_token,
      p_evidence: verifiedEvidence,
      p_now: now.toISOString(),
    });
    if (error) throw error;
    return data;
  }

  const task = await activeTask(action.task_id, action.lease_token, now);
  if (action.action === 'list_repository_files') {
    const scopeId = requireRepositoryBinding(repositoryScope(task), task.company_id);
    const branch = await ensureTeamRepositoryBranch(scopeId, { token: githubToken(), companyId: task.company_id });
    return listRepositoryFiles(action.path, {
      teamId: scopeId,
      companyId: task.company_id,
      ref: branch.branch,
      maxEntries: action.max_entries,
    });
  }

  if (action.action === 'read_repository_file') {
    const scopeId = requireRepositoryBinding(repositoryScope(task), task.company_id);
    const branch = await ensureTeamRepositoryBranch(scopeId, { token: githubToken(), companyId: task.company_id });
    return readRepositoryFile(action.path, {
      teamId: scopeId,
      companyId: task.company_id,
      ref: branch.branch,
      startLine: action.start_line,
      maxLines: action.max_lines,
    });
  }

  if (action.action === 'write_repository_file') {
    const scopeId = requireRepositoryBinding(repositoryScope(task), task.company_id);
    if (!isAllowedRepositoryWritePath(action.path, scopeId)) {
      const error = new Error('Repository write path is outside the approved scope allowlist');
      error.statusCode = 403;
      error.code = 'vyom_repository_path_blocked';
      throw error;
    }
    return writeTeamRepositoryFile(scopeId, action.path, action.content, action.message, {
      token: githubToken(),
      companyId: task.company_id,
    });
  }

  if (action.action === 'write_artifact_file') {
    const path = normalizeArtifactPath(action.path);
    const content = validateArtifactContent(action.content);
    const { data, error } = await supabase.rpc('write_vyom_artifact_file', {
      p_task_id: task.id,
      p_lease_token: action.lease_token,
      p_path: path,
      p_content: content,
      p_mime_type: artifactMimeType(path),
    });
    if (error) throw error;
    return { ok: true, path, mime_type: artifactMimeType(path), file_count: data?.file_count, total_bytes: data?.total_bytes };
  }

  if (action.action === 'open_pull_request') {
    const scopeId = requireRepositoryBinding(repositoryScope(task), task.company_id);
    return openTeamRepositoryPullRequest(
      scopeId,
      action.title,
      action.body,
      { token: githubToken(), companyId: task.company_id },
    );
  }

  throw new Error('Unsupported Vyom bridge action');
}

export default async function handler(req, res) {
  if (!isBridgeAuthorized(req.headers?.authorization, process.env.AUTOPOLIS_VYOM_BRIDGE_TOKEN)) {
    return unauthorized(res);
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') return await listTasks(req, res);
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return fail(res, 405, 'Method not allowed');
    }
    let action;
    try {
      action = validateVyomBridgeAction(req.body || {});
    } catch (error) {
      return fail(res, 400, error.message);
    }
    const result = await runAction(action);
    return res.status(200).json(result);
  } catch (error) {
    const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
    const code = typeof error?.code === 'string' ? error.code : 'vyom_bridge_request_failed';
    if (status >= 500) console.error('Vyom direct bridge error:', code, error?.message || error);
    return fail(res, status, code);
  }
}
