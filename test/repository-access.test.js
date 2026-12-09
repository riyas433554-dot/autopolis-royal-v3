import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeRepositoryPath,
  readRepositoryFile,
  listRepositoryFiles,
  isAllowedRepositoryWritePath,
  ensureTeamRepositoryBranch,
  getTeamRepository,
  teamRepositoryBranch,
  writeTeamRepositoryFile,
  openTeamRepositoryPullRequest,
  verifyTeamRepositoryPullRequest,
} from '../api/repository-access.js';

const TEAM_ID = 'f22f48dd-2085-4260-9b0e-cdedc11ef20b';
const ANDROID_TEAM_ID = '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9';
const BRANCH = 'work/vyom-repair/team-' + TEAM_ID;
const ORIGINAL_REPOSITORY_MAP = process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP;
process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP = JSON.stringify({
  teams: { [TEAM_ID]: 'riyas433554-dot/autopolis-royal-v3' },
  companies: { '10': 'riyas433554-dot/autopolis-royal-v3' },
});

function jsonResponse(status, payload = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  };
}

test('resolves repository bindings only from explicit team/company map entries', () => {
  assert.equal(getTeamRepository(TEAM_ID), 'riyas433554-dot/autopolis-royal-v3');
  assert.equal(getTeamRepository('company-10'), 'riyas433554-dot/autopolis-royal-v3');
  assert.equal(getTeamRepository('company-11'), null);
  assert.equal(teamRepositoryBranch('company-10'), 'work/vyom-repair/company-10');
});


test('team scopes inherit only their explicitly mapped parent company repository', () => {
  const previous = process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP;
  try {
    process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP = JSON.stringify({
      teams: {},
      companies: { '10': 'riyas433554-dot/autopolis-royal-v3' },
    });
    assert.equal(getTeamRepository(TEAM_ID), null);
    assert.equal(getTeamRepository(TEAM_ID, 10), 'riyas433554-dot/autopolis-royal-v3');
    assert.equal(getTeamRepository(TEAM_ID, 11), null);
    process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP = JSON.stringify({
      teams: { [TEAM_ID]: 'riyas433554-dot/vyom-android' },
      companies: { '10': 'riyas433554-dot/autopolis-royal-v3' },
    });
    assert.equal(getTeamRepository(TEAM_ID, 10), 'riyas433554-dot/vyom-android');
  } finally {
    if (previous === undefined) delete process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP;
    else process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP = previous;
  }
});

test('fails closed for missing or malformed repository map entries', async () => {
  const previous = process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP;
  try {
    process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP = JSON.stringify({ teams: {}, companies: {} });
    assert.equal(getTeamRepository(TEAM_ID), null);
    await assert.rejects(
      ensureTeamRepositoryBranch(TEAM_ID, { token: 'x'.repeat(40) }),
      error => error.code === 'autopolis_vyom_repository_binding_missing'
    );
    process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP = '{invalid-json';
    assert.throws(
      () => getTeamRepository(TEAM_ID),
      error => error.code === 'autopolis_vyom_repository_map_invalid'
    );
  } finally {
    if (previous === undefined) delete process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP;
    else process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP = previous;
  }
});

test('normalizes safe repository paths', () => {
  assert.equal(normalizeRepositoryPath('src/worker/task-runner.js'), 'src/worker/task-runner.js');
  assert.equal(normalizeRepositoryPath('.github/workflows/ci.yml'), '.github/workflows/ci.yml');
});

test('rejects traversal, absolute paths, empty segments and secret files', () => {
  for (const path of ['../.env', '/etc/passwd', 'src/../server.js', 'src//file.js', '.env', 'config/.env.production', '']) {
    assert.throws(() => normalizeRepositoryPath(path));
  }
});

test('allows source and test changes but blocks workflow, package and deployment files', () => {
  assert.equal(isAllowedRepositoryWritePath('api/agent-run.js'), true);
  assert.equal(isAllowedRepositoryWritePath('test/agent-run.test.js'), true);
  assert.equal(isAllowedRepositoryWritePath('supabase/migrations/repair.sql'), true);
  assert.equal(isAllowedRepositoryWritePath('.github/workflows/ci.yml'), false);
  assert.equal(isAllowedRepositoryWritePath('package.json'), false);
  assert.equal(isAllowedRepositoryWritePath('render.yaml'), false);
});

test('lists safe root entries from the Android team repository for source discovery', async () => {
  let requestedUrl = '';
  const result = await listRepositoryFiles('', {
    teamId: ANDROID_TEAM_ID,
    fetchImpl: async (url, init = {}) => {
      requestedUrl = String(url);
      assert.equal(init.headers.Accept, 'application/vnd.github+json');
      return jsonResponse(200, {
        truncated: false,
        tree: [
          { path: 'app', type: 'tree' },
          { path: 'app/src/main/kotlin/com/vyom/MainActivity.kt', type: 'blob', size: 1200 },
          { path: 'gradle', type: 'tree' },
          { path: 'gradle/libs.versions.toml', type: 'blob', size: 300 },
          { path: '.github/workflows/build.yml', type: 'blob', size: 200 },
          { path: 'local.properties', type: 'blob', size: 100 },
          { path: 'settings.gradle.kts', type: 'blob', size: 80 },
          { path: 'README.md', type: 'blob', size: 60 },
        ],
      });
    },
  });
  assert.equal(requestedUrl, 'https://api.github.com/repos/riyas433554-dot/vyom-android/git/trees/main?recursive=1');
  assert.deepEqual(result.entries.map(entry => entry.path), ['app', 'app/src/main/kotlin/com/vyom/MainActivity.kt', 'gradle', 'gradle/libs.versions.toml', 'settings.gradle.kts', 'README.md']);
  assert.equal(result.repository, 'riyas433554-dot/vyom-android');
});

test('allows safe Android source and Gradle files but blocks local secrets and signing material', () => {
  assert.equal(isAllowedRepositoryWritePath('app/src/main/kotlin/com/vyom/MainActivity.kt', ANDROID_TEAM_ID), true);
  assert.equal(isAllowedRepositoryWritePath('app/build.gradle.kts', ANDROID_TEAM_ID), true);
  assert.equal(isAllowedRepositoryWritePath('gradle/libs.versions.toml', ANDROID_TEAM_ID), true);
  assert.equal(isAllowedRepositoryWritePath('settings.gradle.kts', ANDROID_TEAM_ID), true);
  assert.equal(isAllowedRepositoryWritePath('local.properties', ANDROID_TEAM_ID), false);
  assert.equal(isAllowedRepositoryWritePath('app/release-signing.jks', ANDROID_TEAM_ID), false);
  assert.equal(isAllowedRepositoryWritePath('.github/workflows/build.yml', ANDROID_TEAM_ID), false);
});

test('routes the Android Control team to its standalone Vyom Android repository', async () => {
  let requestedUrl = '';
  const result = await readRepositoryFile('README.md', {
    teamId: ANDROID_TEAM_ID,
    fetchImpl: async url => {
      requestedUrl = String(url);
      return { status: 200, ok: true, text: async () => '# Vyom Android' };
    },
  });
  assert.equal(result.repository, 'riyas433554-dot/vyom-android');
  assert.equal(requestedUrl, 'https://raw.githubusercontent.com/riyas433554-dot/vyom-android/main/README.md');
});


test('reads a team task from its explicit parent company repository when no team override exists', async () => {
  const previous = process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP;
  let requestedUrl = '';
  try {
    process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP = JSON.stringify({
      teams: {},
      companies: { '10': 'riyas433554-dot/autopolis-royal-v3' },
    });
    const result = await readRepositoryFile('api/agent-run.js', {
      teamId: TEAM_ID,
      companyId: 10,
      fetchImpl: async url => {
        requestedUrl = String(url);
        return { status: 200, ok: true, text: async () => 'company repository content' };
      },
    });
    assert.equal(result.repository, 'riyas433554-dot/autopolis-royal-v3');
    assert.equal(requestedUrl, 'https://raw.githubusercontent.com/riyas433554-dot/autopolis-royal-v3/main/api/agent-run.js');
  } finally {
    if (previous === undefined) delete process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP;
    else process.env.AUTOPOLIS_VYOM_REPOSITORY_MAP = previous;
  }
});

test('reads a selected source range only from the explicitly bound repository and main ref', async () => {
  let requestedUrl = '';
  const result = await readRepositoryFile('api/agent-run.js', {
    teamId: TEAM_ID,
    fetchImpl: async url => {
      requestedUrl = String(url);
      return { status: 200, ok: true, text: async () => 'line one\nline two\nline three' };
    },
    startLine: 2,
    maxLines: 1,
  });

  assert.equal(requestedUrl, 'https://raw.githubusercontent.com/riyas433554-dot/autopolis-royal-v3/main/api/agent-run.js');
  assert.equal(result.content, 'line two');
  assert.equal(result.line_start, 2);
  assert.equal(result.line_end, 2);
  assert.equal(result.has_more, true);
  assert.equal(result.next_start_line, 3);
});

test('reads only the caller team branch when a non-main ref is requested', async () => {
  let requestedUrl = '';
  const result = await readRepositoryFile('api/agent-run.js', {
    ref: BRANCH,
    teamId: TEAM_ID,
    fetchImpl: async url => {
      requestedUrl = String(url);
      return { status: 200, ok: true, text: async () => 'team version' };
    },
  });
  assert.equal(result.ref, BRANCH);
  assert.equal(requestedUrl, 'https://raw.githubusercontent.com/riyas433554-dot/autopolis-royal-v3/' + BRANCH + '/api/agent-run.js');
  await assert.rejects(readRepositoryFile('server.js', { ref: 'work/other-branch', teamId: TEAM_ID, fetchImpl: async () => { throw new Error('must not fetch'); } }), /only main or their own team repair branch/);
});

test('truncates oversized source chunks and reports the next readable line', async () => {
  const content = Array.from({ length: 120 }, () => 'x'.repeat(1000)).join('\n');
  const result = await readRepositoryFile('server.js', {
    teamId: TEAM_ID,
    fetchImpl: async () => ({ status: 200, ok: true, text: async () => content }),
    maxLines: 120,
  });

  assert.equal(result.content.length, 100000);
  assert.equal(result.truncated, true);
  assert.equal(result.has_more, true);
  assert.equal(result.next_start_line, result.line_end + 1);
});

test('rejects invalid source ranges before fetching', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return { status: 200, ok: true, text: async () => '' }; };
  await assert.rejects(readRepositoryFile('server.js', { fetchImpl, startLine: 0 }), /start_line/);
  await assert.rejects(readRepositoryFile('server.js', { fetchImpl, maxLines: 201 }), /max_lines/);
  assert.equal(calls, 0);
});

test('creates a team branch from main and keeps the branch scoped to its team ID', async () => {
  const calls = [];
  const result = await ensureTeamRepositoryBranch(TEAM_ID, {
    token: 'test-token',
    fetchImpl: async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
      if (calls.length === 1) return jsonResponse(404, { message: 'Not Found' });
      if (calls.length === 2) return jsonResponse(200, { object: { sha: 'main-sha' } });
      return jsonResponse(201, { ref: 'refs/heads/' + BRANCH });
    },
  });

  assert.deepEqual(result, { branch: BRANCH, created: true });
  assert.equal(calls[2].body.ref, 'refs/heads/' + BRANCH);
  assert.equal(calls[2].body.sha, 'main-sha');
});

test('writes a source file to the team branch without allowing package or workflow changes', async () => {
  const calls = [];
  const result = await writeTeamRepositoryFile(TEAM_ID, 'api/fix.js', 'export const fixed = true;', 'fix: repair task', {
    token: 'test-token',
    fetchImpl: async (url, init = {}) => {
      const call = { url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null };
      calls.push(call);
      if (calls.length === 1) return jsonResponse(404, { message: 'Not Found' });
      if (calls.length === 2) return jsonResponse(200, { object: { sha: 'main-sha' } });
      if (calls.length === 3) return jsonResponse(201, { ref: 'refs/heads/' + BRANCH });
      if (calls.length === 4) return jsonResponse(404, { message: 'Not Found' });
      return jsonResponse(201, { commit: { sha: 'commit-sha' }, content: { sha: 'blob-sha', html_url: 'https://github.com/example/file' } });
    },
  });

  assert.equal(result.branch, BRANCH);
  assert.equal(result.commit_sha, 'commit-sha');
  assert.equal(calls[4].body.branch, BRANCH);
  assert.equal(Buffer.from(calls[4].body.content, 'base64').toString('utf8'), 'export const fixed = true;');
  await assert.rejects(writeTeamRepositoryFile(TEAM_ID, '.github/workflows/ci.yml', 'bad', 'bad', { token: 'test-token' }), /outside the allowed/);
});

test('fails safely when the server GitHub token is absent', async () => {
  await assert.rejects(ensureTeamRepositoryBranch(TEAM_ID, { token: '' }), /AUTOPOLIS_GITHUB_TOKEN is required/);
});

test('opens one draft PR for the team branch and reuses an existing open PR', async () => {
  let calls = 0;
  const result = await openTeamRepositoryPullRequest(TEAM_ID, 'Vyom repair team PR', 'Verified patch summary', {
    token: 'test-token',
    fetchImpl: async (url, init = {}) => {
      calls += 1;
      if (calls === 1) return jsonResponse(200, []);
      return jsonResponse(201, { number: 456, html_url: 'https://github.com/riyas433554-dot/autopolis-royal-v3/pull/456' });
    },
  });
  assert.deepEqual(result, { number: 456, url: 'https://github.com/riyas433554-dot/autopolis-royal-v3/pull/456', existing: false });
  assert.equal(calls, 2);
});

test('reports a missing repository file as a safe new-file target', async () => {
  const result = await readRepositoryFile('missing.js', {
    teamId: TEAM_ID,
    fetchImpl: async () => ({ status: 404, ok: false, text: async () => '' }),
  });
  assert.equal(result.exists, false);
  assert.equal(result.content, '');
  assert.equal(result.has_more, false);
});


test('verifies a Vyom draft PR only when its team branch and all GitHub checks pass', async () => {
  const calls = [];
  const result = await verifyTeamRepositoryPullRequest(TEAM_ID, 456, {
    token: 'test-token',
    fetchImpl: async (url) => {
      const value = String(url);
      calls.push(value);
      if (value.endsWith('/pulls/456')) return jsonResponse(200, {
        number: 456, state: 'open', draft: true,
        base: { ref: 'main' }, head: { ref: BRANCH, sha: 'a'.repeat(40), repo: { full_name: 'riyas433554-dot/autopolis-royal-v3' } },
      });
      if (value.includes('/check-runs')) return jsonResponse(200, {
        check_runs: [{ name: 'CI', status: 'completed', conclusion: 'success' }],
      });
      if (value.endsWith('/status')) return jsonResponse(200, { state: 'success', statuses: [] });
      throw new Error('Unexpected GitHub URL: ' + value);
    },
  });
  assert.equal(result.verified, true);
  assert.equal(result.pull_request, 456);
  assert.equal(result.head_sha, 'a'.repeat(40));
  assert.equal(result.checks.length, 1);
  assert.equal(calls.length, 3);
});

test('does not verify a draft PR while checks are pending or failing', async () => {
  const common = {
    number: 457, state: 'open', draft: true,
    base: { ref: 'main' }, head: { ref: BRANCH, sha: 'b'.repeat(40), repo: { full_name: 'riyas433554-dot/autopolis-royal-v3' } },
  };
  const pending = await verifyTeamRepositoryPullRequest(TEAM_ID, 457, {
    token: 'test-token',
    fetchImpl: async url => String(url).endsWith('/pulls/457')
      ? jsonResponse(200, common)
      : String(url).includes('/check-runs')
        ? jsonResponse(200, { check_runs: [{ name: 'CI', status: 'in_progress', conclusion: null }] })
        : jsonResponse(200, { state: 'pending', statuses: [] }),
  });
  assert.equal(pending.verified, false);
  assert.equal(pending.reason, 'checks_pending');

  const failed = await verifyTeamRepositoryPullRequest(TEAM_ID, 457, {
    token: 'test-token',
    fetchImpl: async url => String(url).endsWith('/pulls/457')
      ? jsonResponse(200, common)
      : String(url).includes('/check-runs')
        ? jsonResponse(200, { check_runs: [{ name: 'CI', status: 'completed', conclusion: 'failure' }] })
        : jsonResponse(200, { state: 'failure', statuses: [] }),
  });
  assert.equal(failed.verified, false);
  assert.equal(failed.reason, 'checks_failed');
});

test('rejects a PR outside the task team branch and main base', async () => {
  const result = await verifyTeamRepositoryPullRequest(TEAM_ID, 458, {
    token: 'test-token',
    fetchImpl: async () => jsonResponse(200, {
      number: 458, state: 'open', draft: true,
      base: { ref: 'develop' }, head: { ref: 'work/other-team', sha: 'c'.repeat(40) },
    }),
  });
  assert.equal(result.verified, false);
  assert.equal(result.reason, 'pull_request_scope_mismatch');
});
