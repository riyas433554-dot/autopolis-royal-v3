const ANDROID_TEAM_ID = '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9';
const ANDROID_REPOSITORY = 'riyas433554-dot/vyom-android';
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/;

function repositoryMap() {
  const raw = String(process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP || '').trim();
  if (!raw) return { teams: {}, companies: {} };
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const error = new Error('AUTOPOLIS_VYOM_REPOSITORY_MAP must be valid JSON');
    error.statusCode = 503;
    error.code = 'autopolis_vyom_repository_map_invalid';
    throw error;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
      !parsed.teams || typeof parsed.teams !== 'object' || Array.isArray(parsed.teams) ||
      !parsed.companies || typeof parsed.companies !== 'object' || Array.isArray(parsed.companies)) {
    const error = new Error('AUTOPOLIS_VYOM_REPOSITORY_MAP must contain teams and companies objects');
    error.statusCode = 503;
    error.code = 'autopolis_vyom_repository_map_invalid';
    throw error;
  }
  for (const repo of [...Object.values(parsed.teams), ...Object.values(parsed.companies)]) {
    if (typeof repo !== 'string' || !REPOSITORY_PATTERN.test(repo)) {
      const error = new Error('AUTOPOLIS_VYOM_REPOSITORY_MAP contains an invalid owner/repository binding');
      error.statusCode = 503;
      error.code = 'autopolis_vyom_repository_map_invalid';
      throw error;
    }
  }
  return parsed;
}

function repositoryForTeam(scopeId, required = true, companyId = null) {
  if (scopeId === ANDROID_TEAM_ID) return ANDROID_REPOSITORY;
  const scope = String(scopeId || '');
  const map = repositoryMap();
  const isTeamScope = /^[0-9a-f-]{36}$/i.test(scope);
  const isCompanyScope = /^company-[1-9][0-9]{0,8}$/.test(scope);
  const repo = isTeamScope
    ? map.teams[scope] || (Number.isSafeInteger(Number(companyId)) && Number(companyId) > 0
      ? map.companies[String(Number(companyId))]
      : null)
    : isCompanyScope
      ? map.companies[scope.slice('company-'.length)]
      : null;
  if (repo) return repo;
  if (!required) return null;
  const error = new Error('No approved Autopolis repository binding exists for scope ' + (scope || 'unknown'));
  error.statusCode = 503;
  error.code = 'autopolis_vyom_repository_binding_missing';
  throw error;
}

export function getTeamRepository(scopeId, companyId = null) {
  return repositoryForTeam(scopeId, false, companyId);
}

function apiBaseForTeam(scopeId, companyId = null) {
  return 'https://api.github.com/repos/' + repositoryForTeam(scopeId, true, companyId);
}
const REF = 'main';
const MAX_RETURNED_CHARS = 100000;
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

export function teamRepositoryBranch(scopeId) {
  if (typeof scopeId !== 'string' ||
      (!/^[0-9a-f-]{36}$/i.test(scopeId) && !/^company-[1-9][0-9]{0,8}$/.test(scopeId))) {
    throw new Error('A valid team or company repository scope is required for repository writes');
  }
  return 'work/vyom-repair/' + (/^company-/.test(scopeId) ? scopeId : 'team-' + scopeId);
}

function validateRepositoryRef(ref, teamId) {
  if (!ref || ref === 'main') return 'main';
  const expected = teamRepositoryBranch(teamId);
  if (ref !== expected) throw new Error('Agents may read only main or their own team repair branch');
  return expected;
}

export function isAllowedRepositoryWritePath(value, teamId) {
  const path = normalizeRepositoryPath(value);
  if (path.startsWith('.github/') || path.startsWith('.git/') ||
      /(^|\/)package(?:-lock)?\.json$/i.test(path) ||
      /(^|\/)Dockerfile$/i.test(path) || /(^|\/)render\.ya?ml$/i.test(path) ||
      /(^|\/)(local\.properties|[^/]+\.(?:jks|keystore|pem|key|p12|pfx))$/i.test(path)) return false;

  if (teamId === ANDROID_TEAM_ID) {
    const androidAllowedFiles = new Set([
      'README.md', 'build.gradle.kts', 'settings.gradle.kts', 'gradle.properties',
      'app/build.gradle.kts', 'app/proguard-rules.pro',
      'gradle/libs.versions.toml', 'gradle/wrapper/gradle-wrapper.properties',
    ]);
    return androidAllowedFiles.has(path) || path.startsWith('app/src/') || path.startsWith('docs/');
  }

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

export async function listRepositoryFiles(value = '', {
  fetchImpl = fetch,
  ref = REF,
  teamId,
  companyId = null,
  maxEntries = 200,
  token,
} = {}) {
  const path = value === '' ? '' : normalizeRepositoryPath(value);
  if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 500) {
    throw new Error('max_entries must be an integer between 1 and 500');
  }
  const safeRef = validateRepositoryRef(ref, teamId);
  const repository = repositoryForTeam(teamId, true, companyId);
  const url = 'https://api.github.com/repos/' + repository + '/git/trees/' +
    encodeURIComponent(safeRef) + '?recursive=1';
  const headers = token ? githubHeaders(token) : {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const response = await fetchImpl(url, {
    headers,
    signal: AbortSignal.timeout(20000),
  });
  const payload = await response.json().catch(() => null);
  if (response.status === 404) throw new Error('Repository tree not found on ' + safeRef);
  if (!response.ok) throw new Error('Repository tree listing failed with HTTP ' + response.status);
  if (!Array.isArray(payload?.tree)) throw new Error('GitHub returned an invalid repository tree');

  const hiddenSegments = new Set(['.git', '.github', '.gradle', '.idea', '.vscode', 'node_modules', 'build']);
  const prefix = path ? path + '/' : '';
  const entries = payload.tree.filter(entry => {
    if (!entry || !['blob', 'tree'].includes(entry.type) || typeof entry.path !== 'string') return false;
    if (path && !entry.path.startsWith(prefix)) return false;
    const segments = entry.path.split('/');
    if (segments.some(segment =>
      hiddenSegments.has(segment) ||
      /^\.env(?:\.|$)/i.test(segment) ||
      /^local\.properties$/i.test(segment) ||
      /\.(?:jks|keystore|pem|key|p12|pfx)$/i.test(segment)
    )) return false;
    return true;
  }).slice(0, maxEntries).map(entry => ({
    name: entry.path.split('/').pop(),
    path: entry.path,
    type: entry.type === 'tree' ? 'dir' : 'file',
    ...(Number.isFinite(entry.size) ? { size: entry.size } : {}),
  }));

  return {
    repository,
    ref: safeRef,
    path,
    entries,
    has_more: payload.tree.filter(entry =>
      entry && ['blob', 'tree'].includes(entry.type) &&
      (!path || entry.path.startsWith(prefix))
    ).length > maxEntries,
    truncated: Boolean(payload.truncated),
    returned: entries.length,
  };
}

export async function readRepositoryFile(value, {
  fetchImpl = fetch,
  startLine = 1,
  maxLines = 120,
  ref = REF,
  teamId,
  companyId = null,
} = {}) {
  const path = normalizeRepositoryPath(value);
  if (!Number.isInteger(startLine) || startLine < 1 || startLine > 100000) {
    throw new Error('start_line must be an integer between 1 and 100000');
  }
  if (!Number.isInteger(maxLines) || maxLines < 1 || maxLines > 200) {
    throw new Error('max_lines must be an integer between 1 and 200');
  }
  const safeRef = validateRepositoryRef(ref, teamId);
  const repository = repositoryForTeam(teamId, true, companyId);
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const url = 'https://raw.githubusercontent.com/' + repository + '/' + safeRef + '/' + encodedPath;
  const response = await fetchImpl(url, {
    headers: { Accept: 'text/plain' },
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 404) {
    return {
      repository,
      ref: safeRef,
      path,
      exists: false,
      content: '',
      line_start: startLine,
      line_end: startLine - 1,
      total_lines: 0,
      has_more: false,
      truncated: false,
      next_start_line: startLine,
    };
  }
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
    repository,
    ref: safeRef,
    path,
    exists: true,
    line_start: startLine,
    line_end: lineEnd,
    content,
    total_lines: lines.length,
    has_more: lineEnd < lines.length,
    truncated: truncatedByChars,
    next_start_line: lineEnd + 1,
  };
}

export async function ensureTeamRepositoryBranch(teamId, { token, fetchImpl = fetch, companyId = null } = {}) {
  const branch = teamRepositoryBranch(teamId);
  const apiBase = apiBaseForTeam(teamId, companyId);
  const refUrl = apiBase + '/git/ref/heads/' + branch;
  const existing = await githubRequest(refUrl, { token, fetchImpl });
  if (existing.status === 200) return { branch, created: false };
  if (existing.status !== 404) {
    throw new Error('Could not inspect team branch: GitHub returned HTTP ' + existing.status);
  }
  const main = await githubRequest(apiBase + '/git/ref/heads/main', { token, fetchImpl });
  if (main.status !== 200 || !main.payload?.object?.sha) {
    throw new Error('Could not read main branch head for isolated team branch creation');
  }
  const created = await githubRequest(apiBase + '/git/refs', {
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
  companyId = null,
} = {}) {
  const path = normalizeRepositoryPath(value);
  const apiBase = apiBaseForTeam(teamId, companyId);
  const repository = repositoryForTeam(teamId, true, companyId);
  if (!isAllowedRepositoryWritePath(path, teamId)) {
    throw new Error('Repository write path is outside the allowed source, test, migration and documentation areas');
  }
  if (typeof content !== 'string' || !content.trim() || content.length > 100000) {
    throw new Error('Repository file content must be non-empty text up to 100000 characters');
  }
  if (typeof message !== 'string' || !message.trim() || message.trim().length > 160) {
    throw new Error('Commit message must be non-empty text up to 160 characters');
  }
  const { branch, created: branchCreated } = await ensureTeamRepositoryBranch(teamId, { token, fetchImpl, companyId });
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const contentUrl = apiBase + '/contents/' + encodedPath + '?ref=' + encodeURIComponent(branch);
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
  const saved = await githubRequest(apiBase + '/contents/' + encodedPath, {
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
    repository,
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
  companyId = null,
} = {}) {
  const branch = teamRepositoryBranch(teamId);
  const apiBase = apiBaseForTeam(teamId, companyId);
  const repository = repositoryForTeam(teamId, true, companyId);
  const owner = repository.split('/')[0];
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 160) {
    throw new Error('Pull request title must be non-empty text up to 160 characters');
  }
  if (typeof body !== 'string' || !body.trim() || body.length > 10000) {
    throw new Error('Pull request body must be non-empty text up to 10000 characters');
  }
  const existingUrl = apiBase + '/pulls?state=open&base=main&head=' + encodeURIComponent(owner + ':' + branch);
  const existing = await githubRequest(existingUrl, { token, fetchImpl });
  if (existing.status !== 200) throw new Error('Could not inspect existing team pull requests');
  if (Array.isArray(existing.payload) && existing.payload.length) {
    return { number: existing.payload[0].number, url: existing.payload[0].html_url, existing: true };
  }
  const created = await githubRequest(apiBase + '/pulls', {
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


export async function verifyTeamRepositoryPullRequest(teamId, pullRequestNumber, {
  token,
  fetchImpl = fetch,
  companyId = null,
} = {}) {
  if (!Number.isSafeInteger(pullRequestNumber) || pullRequestNumber <= 0) {
    throw new Error('A valid pull request number is required');
  }
  const repository = repositoryForTeam(teamId, true, companyId);
  const branch = teamRepositoryBranch(teamId);
  const apiBase = apiBaseForTeam(teamId, companyId);
  const prResult = await githubRequest(apiBase + '/pulls/' + pullRequestNumber, { token, fetchImpl });
  if (prResult.status !== 200 || !prResult.payload) {
    return { verified: false, reason: 'pull_request_unavailable', checks: [] };
  }
  const pr = prResult.payload;
  if (pr.state !== 'open' || pr.draft !== true || pr.base?.ref !== 'main' ||
      pr.head?.ref !== branch || pr.head?.repo?.full_name !== repository ||
      typeof pr.head?.sha !== 'string' || !/^[0-9a-f]{40}$/i.test(pr.head.sha)) {
    return { verified: false, reason: 'pull_request_scope_mismatch', checks: [] };
  }

  const [checksResult, statusResult] = await Promise.all([
    githubRequest(apiBase + '/commits/' + pr.head.sha + '/check-runs?per_page=100', { token, fetchImpl }),
    githubRequest(apiBase + '/commits/' + pr.head.sha + '/status', { token, fetchImpl }),
  ]);
  if (checksResult.status !== 200 || !Array.isArray(checksResult.payload?.check_runs) ||
      statusResult.status !== 200 || !statusResult.payload) {
    return { verified: false, reason: 'checks_unavailable', checks: [] };
  }

  const checks = checksResult.payload.check_runs.map(item => ({
    name: String(item.name || 'unnamed check').slice(0, 120),
    status: item.status || 'unknown',
    conclusion: item.conclusion || null,
  }));
  const statuses = Array.isArray(statusResult.payload.statuses) ? statusResult.payload.statuses : [];
  const failed = checks.some(item => item.status === 'completed' && item.conclusion !== 'success') ||
    ['failure', 'error'].includes(String(statusResult.payload.state || '').toLowerCase());
  if (failed) {
    return { verified: false, reason: 'checks_failed', pull_request: pullRequestNumber, head_sha: pr.head.sha, checks };
  }
  const pending = checks.length === 0 ||
    checks.some(item => item.status !== 'completed' || item.conclusion !== 'success') ||
    (statuses.length > 0 && statuses.some(item => item.state !== 'success')) ||
    (statuses.length === 0 && String(statusResult.payload.state || '').toLowerCase() === 'pending');
  if (pending) {
    return { verified: false, reason: 'checks_pending', pull_request: pullRequestNumber, head_sha: pr.head.sha, checks };
  }
  return {
    verified: true,
    pull_request: pullRequestNumber,
    pull_request_url: pr.html_url || null,
    repository,
    branch,
    head_sha: pr.head.sha,
    checks,
  };
}
