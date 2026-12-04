const REPOSITORY = 'riyas433554-dot/autopolis-royal-v3';
const API_BASE = 'https://api.github.com/repos/' + REPOSITORY;
const REF = 'main';
const MAX_RETURNED_CHARS = 9000;
const ALLOWED_WRITE_ROOTS = [
  'api', 'src', 'test', 'tests', 'docs',
  'autopolis-intelligence-v2', 'render-worker', 'voice-studio-api',
  'supabase/migrations',
];
const ALLOWED_ROOT_FILES = new Set([
  'task-runner.js', 'team-dispatch.js', 'agent-finalizer.js', 'agent-completion.js', 'server.js',
]);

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

export function teamRepositoryBranch(teamId) {
  if (typeof teamId !== 'string' || !/^[0-9a-f-]{36}$/i.test(teamId)) {
    throw new Error('A valid team_id is required for repository writes');
  }
  return 'work/vyom-repair/team-' + teamId;
}

function validateRepositoryRef(ref, teamId) {
  if (!ref || ref === 'main') return 'main';
  const expected = teamRepositoryBranch(teamId);
  if (ref !== expected) throw new Error('Agents may read only main or their own team repair branch');
  return expected;
}

export function isAllowedRepositoryWritePath(value) {
  const path = normalizeRepositoryPath(value);
  if (path.startsWith('.github/') || path.startsWith('.git/') ||
      /(^|\/)package(?:-lock)?\.json$/i.test(path) ||
      /(^|\/)Dockerfile$/i.test(path) || /(^|\/)render\.ya?ml$/i.test(path)) return false;
  return ALLOWED_ROOT_FILES.has(path) || ALLOWED_WRITE_ROOTS.some(root =>
    path === root || path.startsWith(root + '/')
  );
}

function githubHeaders(token) {
  return {
    Authorization: 'Bearer ' + token,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function githubRequest(url, { token, fetchImpl = fetch, method = 'GET', body } = {}) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('AUTOPOLIS_GITHUB_TOKEN is required for repository writes; add a repository-scoped token to the server environment');
  }
  const response = await fetchImpl(url, {
    method,
    headers: githubHeaders(token),
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20000),
  });
  const payload = await response.json().catch(() => null);
  return { status: response.status, payload };
}

export async function readRepositoryFile(value, {
  fetchImpl = fetch,
  startLine = 1,
  maxLines = 120,
  ref = REF,
  teamId,
} = {}) {
  const path = normalizeRepositoryPath(value);
  if (!Number.isInteger(startLine) || startLine < 1 || startLine > 100000) {
    throw new Error('start_line must be an integer between 1 and 100000');
  }
  if (!Number.isInteger(maxLines) || maxLines < 1 || maxLines > 200) {
    throw new Error('max_lines must be an integer between 1 and 200');
  }
  const safeRef = validateRepositoryRef(ref, teamId);
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const url = 'https://raw.githubusercontent.com/' + REPOSITORY + '/' + safeRef + '/' + encodedPath;
  const response = await fetchImpl(url, {
    headers: { Accept: 'text/plain' },
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 404) throw new Error('Repository file not found on ' + safeRef + ': ' + path);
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
    ref: safeRef,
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

export async function ensureTeamRepositoryBranch(teamId, { token, fetchImpl = fetch } = {}) {
  const branch = teamRepositoryBranch(teamId);
  const refUrl = API_BASE + '/git/ref/heads/' + branch;
  const existing = await githubRequest(refUrl, { token, fetchImpl });
  if (existing.status === 200) return { branch, created: false };
  if (existing.status !== 404) {
    throw new Error('Could not inspect team branch: GitHub returned HTTP ' + existing.status);
  }
  const main = await githubRequest(API_BASE + '/git/ref/heads/main', { token, fetchImpl });
  if (main.status !== 200 || !main.payload?.object?.sha) {
    throw new Error('Could not read main branch head for isolated team branch creation');
  }
  const created = await githubRequest(API_BASE + '/git/refs', {
    token,
    fetchImpl,
    method: 'POST',
    body: { ref: 'refs/heads/' + branch, sha: main.payload.object.sha },
  });
  if (created.status === 201) return { branch, created: true };
  if (created.status === 422) {
    const raced = await githubRequest(refUrl, { token, fetchImpl });
    if (raced.status === 200) return { branch, created: false };
  }
  throw new Error('Could not create isolated team branch: GitHub returned HTTP ' + created.status);
}

export async function writeTeamRepositoryFile(teamId, value, content, message, {
  token,
  fetchImpl = fetch,
} = {}) {
  const path = normalizeRepositoryPath(value);
  if (!isAllowedRepositoryWritePath(path)) {
    throw new Error('Repository write path is outside the allowed source, test, migration and documentation areas');
  }
  if (typeof content !== 'string' || !content.trim() || content.length > 100000) {
    throw new Error('Repository file content must be non-empty text up to 100000 characters');
  }
  if (typeof message !== 'string' || !message.trim() || message.trim().length > 160) {
    throw new Error('Commit message must be non-empty text up to 160 characters');
  }
  const { branch, created: branchCreated } = await ensureTeamRepositoryBranch(teamId, { token, fetchImpl });
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const contentUrl = API_BASE + '/contents/' + encodedPath + '?ref=' + encodeURIComponent(branch);
  const current = await githubRequest(contentUrl, { token, fetchImpl });
  if (current.status !== 200 && current.status !== 404) {
    throw new Error('Could not inspect current file on team branch: GitHub returned HTTP ' + current.status);
  }
  const body = {
    message: message.trim(),
    content: Buffer.from(content, 'utf8').toString('base64'),
    branch,
    ...(current.status === 200 && current.payload?.sha ? { sha: current.payload.sha } : {}),
  };
  const saved = await githubRequest(API_BASE + '/contents/' + encodedPath, {
    token,
    fetchImpl,
    method: 'PUT',
    body,
  });
  if (saved.status !== 200 && saved.status !== 201) {
    const detail = saved.payload?.message ? ': ' + String(saved.payload.message).slice(0, 300) : '';
    throw new Error('GitHub file write failed with HTTP ' + saved.status + detail + '; reread the team branch and retry if another agent wrote the same file');
  }
  return {
    repository: REPOSITORY,
    branch,
    branch_created: branchCreated,
    path,
    commit_sha: saved.payload?.commit?.sha || null,
    content_sha: saved.payload?.content?.sha || null,
    html_url: saved.payload?.content?.html_url || null,
  };
}

export async function openTeamRepositoryPullRequest(teamId, title, body, {
  token,
  fetchImpl = fetch,
} = {}) {
  const branch = teamRepositoryBranch(teamId);
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 160) {
    throw new Error('Pull request title must be non-empty text up to 160 characters');
  }
  if (typeof body !== 'string' || !body.trim() || body.length > 10000) {
    throw new Error('Pull request body must be non-empty text up to 10000 characters');
  }
  const existingUrl = API_BASE + '/pulls?state=open&base=main&head=riyas433554-dot%3A' + encodeURIComponent(branch);
  const existing = await githubRequest(existingUrl, { token, fetchImpl });
  if (existing.status !== 200) throw new Error('Could not inspect existing team pull requests');
  if (Array.isArray(existing.payload) && existing.payload.length) {
    return { number: existing.payload[0].number, url: existing.payload[0].html_url, existing: true };
  }
  const created = await githubRequest(API_BASE + '/pulls', {
    token,
    fetchImpl,
    method: 'POST',
    body: { title: title.trim(), body: body.trim(), head: branch, base: 'main', draft: true },
  });
  if (created.status !== 201) {
    const detail = created.payload?.message ? ': ' + String(created.payload.message).slice(0, 300) : '';
    throw new Error('Could not open team draft pull request; GitHub returned HTTP ' + created.status + detail);
  }
  return { number: created.payload.number, url: created.payload.html_url, existing: false };
}
