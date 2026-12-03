export const RESOURCE_BUCKET = 'autopolis-reference-assets';
export const MAX_RESOURCE_FILE_BYTES = 100 * 1024 * 1024;

const BLOCKED_MIME_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
  'application/x-msdownload',
  'application/x-executable',
  'application/x-dosexec',
  'application/x-sh',
  'application/x-mach-binary',
]);

const BLOCKED_FILE_EXTENSIONS = new Set([
  '.html', '.htm', '.xhtml', '.mhtml', '.svg',
  '.js', '.mjs', '.cjs', '.vbs', '.vbe', '.wsf', '.wsh',
  '.sh', '.bash', '.zsh', '.bat', '.cmd', '.ps1',
  '.exe', '.dll', '.so', '.dylib', '.com', '.scr', '.pif',
  '.hta', '.msi', '.jar', '.apk', '.app',
]);

export function safeResourceFilename(value) {
  const raw = String(value || '').split(/[\\/]/).pop().trim();
  const safe = raw.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 120);
  return safe || 'reference-file';
}

export function validateResourceFile(input = {}) {
  const fileName = safeResourceFilename(input.file_name);
  const extension = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.')).toLowerCase() : '';
  const mimeType = String(input.mime_type || 'application/octet-stream').toLowerCase().split(';')[0].trim();
  const sizeBytes = Number(input.size_bytes);
  const validMime = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(mimeType);
  if (!validMime || BLOCKED_MIME_TYPES.has(mimeType) || BLOCKED_FILE_EXTENSIONS.has(extension)) {
    return { ok: false, error: 'This active or executable file type is blocked. Other common creative, media, archive and project files are supported.' };
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_RESOURCE_FILE_BYTES) {
    return { ok: false, error: 'File must be between 1 byte and 100 MB.' };
  }
  return { ok: true, file_name: fileName, mime_type: mimeType, size_bytes: sizeBytes };
}

export function validateUploadedResourceMetadata(metadata, expected) {
  const actualSize = Number(metadata?.size);
  const actualMime = String(metadata?.mimetype || metadata?.contentType || '').toLowerCase().split(';')[0].trim();
  if (!Number.isSafeInteger(actualSize) || actualSize <= 0 || actualSize !== expected.size_bytes || actualSize > MAX_RESOURCE_FILE_BYTES) {
    return { ok: false, error: 'Uploaded file size did not match the prepared file' };
  }
  if (!actualMime || actualMime !== expected.mime_type) {
    return { ok: false, error: 'Uploaded file content type did not match the prepared file' };
  }
  return { ok: true, size_bytes: actualSize, mime_type: actualMime };
}

export function filterVisibleReferenceResources(resources, ownerCanReadAll = false) {
  const items = Array.isArray(resources) ? resources : [];
  return ownerCanReadAll ? items : items.filter(item => item?.reference_status === 'active');
}

export function isResourceOwner(req, env = process.env) {
  const token = env.AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN || '';
  return Boolean(token && req?.headers?.authorization === 'Bearer ' + token);
}
