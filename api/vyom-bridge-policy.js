import { timingSafeEqual } from 'node:crypto';
import { normalizeRepositoryPath } from './repository-access.js';
import { normalizeArtifactPath, validateArtifactContent } from './artifact-utils.js';

const DELIVERABLE_TYPES = new Set([
  'app', 'website', 'automation', 'game', 'ad', 'video', 'reel', 'anime',
  'movie', 'proposal', 'report', 'design', 'code', 'other', 'audio',
  'blender', 'vfx', 'cgi', '3d',
]);

export function isBridgeAuthorized(header, configuredToken) {
  if (typeof configuredToken !== 'string' || configuredToken.length < 32 ||
      typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const supplied = Buffer.from(header.slice(7), 'utf8');
  const expected = Buffer.from(configuredToken, 'utf8');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function validateBridgeTask(body = {}) {
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) throw new Error('title is required');
  if (title.length > 160) throw new Error('title must be 160 characters or fewer');

  const description = typeof body.description === 'string'
    ? body.description.trim().slice(0, 12000)
    : '';
  const priority = ['low', 'medium', 'high', 'critical'].includes(body.priority)
    ? body.priority
    : 'medium';
  const deliverable_type = body.deliverable_type === undefined
    ? 'code'
    : body.deliverable_type;
  if (!DELIVERABLE_TYPES.has(deliverable_type)) {
    throw new Error('deliverable_type is not supported');
  }
  return { title, description, priority, deliverable_type };
}


const TASK_ID_PATTERN = /^[1-9][0-9]{0,8}$/;
const LEASE_TOKEN_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SOURCE_REVISION_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function taskId(value) {
  if (!Number.isSafeInteger(value) || value <= 0 || !TASK_ID_PATTERN.test(String(value))) {
    throw new Error('task_id must be a positive integer');
  }
  return value;
}

function leaseToken(value) {
  if (typeof value !== 'string' || !LEASE_TOKEN_PATTERN.test(value)) {
    throw new Error('A valid lease token is required');
  }
  return value;
}

function boundedText(value, name, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maxLength) {
    throw new Error(name + ' must be non-empty text up to ' + maxLength + ' characters');
  }
  return value.trim();
}

export function isVyomBacklogVisibleTask(task = {}) {
  if (!task || !Number.isSafeInteger(Number(task.id)) || Number(task.id) <= 0) return false;
  if (Number(task.company_id) === VYOM_CONSTRUCTION_COMPANY_ID ||
      String(task.team_id || '') === VYOM_CONSTRUCTION_TEAM_ID) return false;
  if (/superseded/i.test(String(task.error || ''))) return false;
  if (['awaiting_preview', 'awaiting_review'].includes(String(task.status || ''))) return true;
  return isVyomEligibleTask(task);
}

export function validateVyomBridgeAction(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('body must be an object');
  const action = typeof body.action === 'string' ? body.action.trim() : '';
  const id = taskId(body.task_id);

  if (action === 'claim') {
    const source_revision = boundedText(body.source_revision, 'source_revision', 64);
    if (!SOURCE_REVISION_PATTERN.test(source_revision)) throw new Error('source_revision must be a valid UUID');
    return { action, task_id: id, lease_token: leaseToken(body.lease_token), source_revision };
  }

  const lease = leaseToken(body.lease_token);
  if (action === 'heartbeat') {
    const progress = body.progress === undefined ? 10 : body.progress;
    if (!Number.isInteger(progress) || progress < 0 || progress > 90) {
      throw new Error('progress must be an integer between 0 and 90');
    }
    return { action, task_id: id, lease_token: lease, progress };
  }
  if (action === 'release') {
    return { action, task_id: id, lease_token: lease, reason: boundedText(body.reason, 'reason', 500) };
  }
  if (action === 'write_repository_file') {
    const path = normalizeRepositoryPath(body.path);
    const content = boundedText(body.content, 'content', 100000);
    const message = boundedText(body.message, 'message', 160);
    return { action, task_id: id, lease_token: lease, path, content, message };
  }
  if (action === 'write_artifact_file') {
    const path = normalizeArtifactPath(body.path);
    const content = validateArtifactContent(body.content);
    return { action, task_id: id, lease_token: lease, path, content };
  }
  if (action === 'list_repository_files') {
    const path = body.path === undefined ? '' : body.path;
    if (typeof path !== 'string' || path.length > 240) throw new Error('path must be text up to 240 characters');
    const max_entries = body.max_entries === undefined ? 100 : body.max_entries;
    if (!Number.isInteger(max_entries) || max_entries < 1 || max_entries > 200) throw new Error('max_entries must be between 1 and 200');
    return { action, task_id: id, lease_token: lease, path, max_entries };
  }
  if (action === 'read_repository_file') {
    const path = normalizeRepositoryPath(body.path);
    const start_line = body.start_line === undefined ? 1 : body.start_line;
    const max_lines = body.max_lines === undefined ? 120 : body.max_lines;
    if (!Number.isInteger(start_line) || start_line < 1 || start_line > 100000) throw new Error('start_line must be between 1 and 100000');
    if (!Number.isInteger(max_lines) || max_lines < 1 || max_lines > 200) throw new Error('max_lines must be between 1 and 200');
    return { action, task_id: id, lease_token: lease, path, start_line, max_lines };
  }
  if (action === 'open_pull_request') {
    return {
      action, task_id: id, lease_token: lease,
      title: boundedText(body.title, 'title', 160),
      body: boundedText(body.body, 'body', 10000),
    };
  }
  if (action === 'verify') {
    const evidence = body.evidence;
    if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence) ||
        !Array.isArray(evidence.checks) || evidence.checks.length < 1 || evidence.checks.length > 20) {
      throw new Error('Verification evidence must contain 1 to 20 checks');
    }
    const checks = evidence.checks.map((check, index) => {
      if (!check || typeof check !== 'object' || Array.isArray(check) ||
          typeof check.passed !== 'boolean') throw new Error('Every verification check needs a passed boolean');
      return {
        name: boundedText(check.name, 'check name', 100),
        passed: check.passed,
        ...(typeof check.details === 'string' ? { details: check.details.slice(0, 500) } : {}),
      };
    });
    if (evidence.passed !== true || checks.some(check => !check.passed)) {
      throw new Error('Verification checks must all pass');
    }
    const safeEvidence = { passed: true, checks };
    if (typeof evidence.summary === 'string') safeEvidence.summary = evidence.summary.slice(0, 2000);
    if (evidence.pull_request && typeof evidence.pull_request === 'object' && !Array.isArray(evidence.pull_request)) {
      const number = evidence.pull_request.number;
      if (!Number.isSafeInteger(number) || number <= 0) throw new Error('pull_request.number must be a positive integer');
      safeEvidence.pull_request = { number };
    }
    if (Array.isArray(evidence.artifacts)) {
      if (evidence.artifacts.length < 1 || evidence.artifacts.length > 20) {
        throw new Error('Verification evidence must list 1 to 20 artifacts when artifact evidence is supplied');
      }
      safeEvidence.artifacts = evidence.artifacts.map(item => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid artifact evidence');
        return {
          path: normalizeArtifactPath(item.path),
          ...(typeof item.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(item.sha256) ? { sha256: item.sha256 } : {}),
        };
      });
      if (new Set(safeEvidence.artifacts.map(item => item.path)).size !== safeEvidence.artifacts.length) {
        throw new Error('Verification artifact paths must be unique');
      }
    }
    if (!safeEvidence.pull_request && !safeEvidence.artifacts?.length) {
      throw new Error('Verification evidence must identify a draft pull request or at least one private artifact');
    }
    return { action, task_id: id, lease_token: lease, evidence: safeEvidence };
  }
  if (action === 'complete') {
    if (typeof body.verification_id !== 'string' || !LEASE_TOKEN_PATTERN.test(body.verification_id)) {
      throw new Error('A valid server verification ID is required');
    }
    const result = body.result === undefined ? 'Completed by Vyom with verified evidence' : boundedText(body.result, 'result', 5000);
    return { action, task_id: id, lease_token: lease, verification_id: body.verification_id, result };
  }
  throw new Error('Unsupported Vyom bridge action');
}


const VYOM_CONSTRUCTION_COMPANY_ID = 16;
const VYOM_CONSTRUCTION_TEAM_ID = '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9';
const LEGACY_COMPANY_MIN_ID = 1;
const LEGACY_COMPANY_MAX_ID = 13;

function isExcludedAutopolisTaskScope(task = {}) {
  const companyId = task.company_id == null ? null : Number(task.company_id);
  return (companyId != null && companyId >= LEGACY_COMPANY_MIN_ID && companyId <= LEGACY_COMPANY_MAX_ID) ||
    companyId === VYOM_CONSTRUCTION_COMPANY_ID ||
    String(task.team_id || '') === VYOM_CONSTRUCTION_TEAM_ID;
}

function isSupersededTask(task = {}) {
  return task.superseded_at != null || task.superseded_by_task_id != null ||
    /superseded/i.test(String(task.error || ''));
}

export function isVyomBacklogVisibleTask(task = {}) {
  if (!task || !Number.isSafeInteger(Number(task.id)) || Number(task.id) <= 0) return false;
  if (!['queued', 'error', 'awaiting_preview', 'awaiting_review'].includes(String(task.status || ''))) return false;
  if (isExcludedAutopolisTaskScope(task) || isSupersededTask(task)) return false;
  return true;
}

export function isVyomEligibleTask(task = {}) {
  if (!task || !Number.isSafeInteger(Number(task.id)) || Number(task.id) <= 0) return false;
  if (!['queued', 'error'].includes(String(task.status || ''))) return false;
  if (isExcludedAutopolisTaskScope(task) || isSupersededTask(task)) return false;
  if (task.assigned_agent_id != null) {
    if (task.status !== 'error') return false;
    if (!['idle', 'error'].includes(String(task.assigned_agent?.status || '').toLowerCase())) return false;
  }
  return true;
}
