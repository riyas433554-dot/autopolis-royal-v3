import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeRepositoryPath,
  companyTaskRepositoryBranch,
  readRepositoryFile,
  listRepositoryFiles,
  isAllowedRepositoryWritePath,
  ensureTeamRepositoryBranch,
  writeTeamRepositoryFile,
  openTeamRepositoryPullRequest,
} from '../api/repository-access.js';

const TEAM_ID = 'f22f48dd-2085-4260-9b0e-cdedc11ef20b';
const ANDROID_TEAM_ID = '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9';
const BRANCH = 'work/vyom-repair/team-' + TEAM_ID;

function jsonResponse(status, payload = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  };
}

test('creates isolated company-task branches and rejects invalid IDs', () => {
  assert.equal(companyTaskRepositoryBranch(8, 230), 'work/company-8/task-230');
  assert.equal(companyTaskRepositoryBranch(14, 232), 'work/company-14/task-232');
  assert.throws(() => companyTaskRepositoryBranch(0, 230), /company_id/);
  assert.throws(() => companyTaskRepositoryBranch(8, 0), /task_id/);
});

test('reads only the caller company task branch when requested', async () => {
  const ownBranch = companyTaskRepositoryBranch(8, 230);
  let requestedUrl = '';
  const result = await readRepositoryFile('docs/craft-plan.md', {
    ref: ownBranch,
    companyId: 8,
    taskId: 230,
    fetchImpl: async url => {
      requestedUrl = String(url);
      return { status: 200, ok: true, text: async () => '# Company task plan' };
    },
  });
  assert.equal(result.ref, ownBranch);
  assert.equal(result.repository, 'riyas433554-dot/autopolis-royal-v3');
  assert.equal(requestedUrl, 'https://raw.githubusercontent.com/riyas433554-dot/autopolis-royal-v3/' + ownBranch + '/docs/craft-plan.md');
  await assert.rejects(
    readRepositoryFile('docs/craft-plan.md', {
      ref: companyTaskRepositoryBranch(8, 231),
      companyId: 8,
      taskId: 230,
      fetchImpl: async () => { throw new Error('must not fetch another task branch'); },
    }),
    /own isolated company task branch/,
  );
});

test('creates a company task branch from main without touching main', async () => {
  const calls = [];
  const result = await ensureTeamRepositoryBranch(null, {
    companyId: 8,
    taskId: 230,
    token: 'test-token',
    fetchImpl: async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
      if (calls.length === 1) return jsonResponse(404, { message: 'Not Found' });
      if (calls.length === 2) return jsonResponse(200, { object: { sha: 'main-sha' } });
      return jsonResponse(201, { ref: 'refs/heads/work/company-8/task-230' });
    },
  });
  assert.deepEqual(result, { branch: 'work/company-8/task-230', created: true });
  assert.match(calls[0].url, /git\/ref\/heads\/work%2Fcompany-8%2Ftask-230$/);
  assert.equal(calls[2].body.ref, 'refs/heads/work/company-8/task-230');
  assert.equal(calls[2].body.sha, 'main-sha');
});

test('writes company task files only to that task isolated branch', async () => {
  const calls = [];
  const result = await writeTeamRepositoryFile(null, 'docs/craft-plan.md', '# Verified plan', 'docs: add company task plan', {
    companyId: 8,
    taskId: 230,
    token: 'test-token',
    fetchImpl: async (url, init = {}) => {
      const call = { url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null };
      calls.push(call);
      if (calls.length === 1) return jsonResponse(404, { message: 'Not Found' });
      if (calls.length === 2) return jsonResponse(200, { object: { sha: 'main-sha' } });
      if (calls.length === 3) return jsonResponse(201, { ref: 'refs/heads/work/company-8/task-230' });
      if (calls.length === 4) return jsonResponse(404, { message: 'Not Found' });
      return jsonResponse(201, { commit: { sha: 'commit-sha' }, content: { sha: 'blob-sha', html_url: 'https://github.com/example/file' } });
    },
  });
  assert.equal(result.branch, 'work/company-8/task-230');
  assert.equal(result.commit_sha, 'commit-sha');
  assert.equal(calls[4].body.branch, 'work/company-8/task-230');
  assert.equal(Buffer.from(calls[4].body.content, 'base64').toString('utf8'), '# Verified plan');
  assert.equal(calls[4].url.includes('/contents/docs/craft-plan.md'), true);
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

test('reads a selected source range only from the fixed public repository and main ref', async () => {
  let requestedUrl = '';
  const result = await readRepositoryFile('api/agent-run.js', {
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
  const content = Array.from({ length: 120 }, () => 'x'.repeat(100)).join('\n');
  const result = await readRepositoryFile('server.js', {
    fetchImpl: async () => ({ status: 200, ok: true, text: async () => content }),
    maxLines: 120,
  });

  assert.equal(result.content.length, 9000);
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

test('reports missing repository files clearly', async () => {
  await assert.rejects(
    readRepositoryFile('missing.js', {
      fetchImpl: async () => ({ status: 404, ok: false, text: async () => '' }),
    }),
    /not found on main/,
  );
});
