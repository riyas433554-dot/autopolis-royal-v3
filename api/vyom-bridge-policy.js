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

export function validateVyomBridgeAction(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('body must be an object');
  const action = typeof body.action === 'string' ? body.action.trim() : '';
  const id = taskId(body.task_id);

  if (action === 'claim') return { action, task_id: id };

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
  if (action === 'open_pull_request') {
    return {
      action, task_id: id, lease_token: lease,
      title: boundedText(body.title, 'title', 160),
      body: boundedText(body.body, 'body', 10000),
    };
  }
  if (action === 'complete') {
    if (typeof body.verification_id !== 'string' || !LEASE_TOKEN_PATTERN.test(body.verification_id)) {
      throw new Error('A valid server verification ID is required');
    }
    return { action, task_id: id, lease_token: lease, verification_id: body.verification_id };
  }
  throw new Error('Unsupported Vyom bridge action');
}
