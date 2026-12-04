const REPOSITORY = 'riyas433554-dot/autopolis-royal-v3';
const REF = 'main';
const MAX_RETURNED_CHARS = 12000;

export function normalizeRepositoryPath(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Repository path must be non-empty text');
  const path = value.trim().replace(/\\/g, '/');
  if (path.length > 240 || path.startsWith('/') || path.includes('\0')) {
    throw new Error('Repository path is invalid');
  }
  const segments = path.split('/');
  if (segments.some(segment =>
    !segment || segment === '.' || segment === '..' ||
    !/^[A-Za-z0-9._-]+$/.test(segment) ||
    /^\.env(?:\.|$)/i.test(segment)
  )) {
    throw new Error('Repository path contains an unsafe segment');
  }
  return segments.join('/');
}

export async function readRepositoryFile(value, { fetchImpl = fetch } = {}) {
  const path = normalizeRepositoryPath(value);
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const url = 'https://raw.githubusercontent.com/' + REPOSITORY + '/' + REF + '/' + encodedPath;
  const response = await fetchImpl(url, {
    headers: { Accept: 'text/plain' },
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 404) throw new Error('Repository file not found on ' + REF + ': ' + path);
  if (!response.ok) throw new Error('Repository file read failed with HTTP ' + response.status);
  const content = await response.text();
  return {
    repository: REPOSITORY,
    ref: REF,
    path,
    content: content.slice(0, MAX_RETURNED_CHARS),
    total_chars: content.length,
    truncated: content.length > MAX_RETURNED_CHARS,
  };
}
