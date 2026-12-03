export const RESOURCE_BUCKET = 'autopolis-reference-assets';
export const MAX_RESOURCE_FILE_BYTES = 100 * 1024 * 1024;

const ALLOWED_EXACT_MIME_TYPES = new Set([
  'application/pdf',
  'application/zip',
  'application/x-zip-compressed',
  'application/json',
  'text/plain',
  'text/markdown',
  'application/octet-stream',
]);

export function safeResourceFilename(value) {
  const raw = String(value || '').split(/[\\/]/).pop().trim();
  const safe = raw.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 120);
  return safe || 'reference-file';
}

export function validateResourceFile(input = {}) {
  const fileName = safeResourceFilename(input.file_name);
  const mimeType = String(input.mime_type || 'application/octet-stream').toLowerCase().split(';')[0].trim();
  const sizeBytes = Number(input.size_bytes);
  const allowed = mimeType.startsWith('image/') || mimeType.startsWith('video/') ||
    mimeType.startsWith('audio/') || ALLOWED_EXACT_MIME_TYPES.has(mimeType);
  if (!allowed) return { ok: false, error: 'File type not allowed. Use images, video, audio, PDF, ZIP, JSON or text files.' };
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_RESOURCE_FILE_BYTES) {
    return { ok: false, error: 'File must be between 1 byte and 100 MB.' };
  }
  return { ok: true, file_name: fileName, mime_type: mimeType, size_bytes: sizeBytes };
}

export function isResourceOwner(req, env = process.env) {
  const token = env.AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN || '';
  return Boolean(token && req?.headers?.authorization === 'Bearer ' + token);
}
