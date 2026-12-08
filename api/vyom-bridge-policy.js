import { timingSafeEqual } from 'node:crypto';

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
