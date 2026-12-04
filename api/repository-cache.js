export function formatCachedRepositoryFiles(rows, {
  repository,
  ref = 'main',
  path = '',
  maxEntries = 200,
} = {}) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const limit = Math.max(1, Math.min(Number(maxEntries) || 200, 500));
  const entries = rows.slice(0, limit).map(row => ({
    name: String(row.path || '').split('/').pop(),
    path: row.path,
    type: 'file',
    ...(Number.isFinite(Number(row.bytes)) ? { size: Number(row.bytes) } : {}),
  }));
  return {
    repository,
    ref,
    path,
    entries,
    has_more: rows.length > limit,
    returned: entries.length,
    source: 'supabase-cache',
    snapshot_complete: false,
  };
}

export function formatCachedRepositoryFile(rows, {
  repository,
  ref = 'main',
  path,
  startLine = 1,
  maxLines = 120,
} = {}) {
  if (!Array.isArray(rows) || rows.length === 0 || typeof rows[0]?.content !== 'string') return null;
  const lines = rows[0].content.split(/\r?\n/);
  const start = Math.max(1, Math.floor(Number(startLine) || 1));
  const limit = Math.max(1, Math.min(Math.floor(Number(maxLines) || 120), 200));
  const end = Math.min(lines.length, start + limit - 1);
  const content = lines.slice(start - 1, end)
    .map((line, index) => (start + index) + ': ' + line)
    .join('\n');
  return {
    repository,
    ref,
    path,
    content,
    totalLines: lines.length,
    lineRange: { start, end },
    truncated: end < lines.length,
    source: 'supabase-cache',
  };
}
