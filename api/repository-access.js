const REPOSITORY = 'riyas433554-dot/autopolis-royal-v3';
const REF = 'main';
const MAX_RETURNED_CHARS = 9000;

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

export async function readRepositoryFile(value, {
  fetchImpl = fetch,
  startLine = 1,
  maxLines = 120,
} = {}) {
  const path = normalizeRepositoryPath(value);
  if (!Number.isInteger(startLine) || startLine < 1 || startLine > 100000) {
    throw new Error('start_line must be an integer between 1 and 100000');
  }
  if (!Number.isInteger(maxLines) || maxLines < 1 || maxLines > 200) {
    throw new Error('max_lines must be an integer between 1 and 200');
  }
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const url = 'https://raw.githubusercontent.com/' + REPOSITORY + '/' + REF + '/' + encodedPath;
  const response = await fetchImpl(url, {
    headers: { Accept: 'text/plain' },
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 404) throw new Error('Repository file not found on ' + REF + ': ' + path);
  if (!response.ok) throw new Error('Repository file read failed with HTTP ' + response.status);
  const source = await response.text();
  const lines = source.split('\n');
  const selected = lines.slice(startLine - 1, startLine - 1 + maxLines);
  const selectedText = selected.join('\n');
  const content = selectedText.slice(0, MAX_RETURNED_CHARS);
  const truncatedByChars = selectedText.length > MAX_RETURNED_CHARS;
  const linesReturned = truncatedByChars ? content.split('\n').length : selected.length;
  const lineEnd = startLine + Math.max(0, linesReturned - 1);
  return {
    repository: REPOSITORY,
    ref: REF,
    path,
    line_start: startLine,
    line_end: lineEnd,
    content,
    total_lines: lines.length,
    has_more: lineEnd < lines.length,
    truncated: truncatedByChars,
    next_start_line: lineEnd + 1,
  };
}
