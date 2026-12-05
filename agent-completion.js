const STATUS_LINE = /^\s*(?:\*\*)?(?:completion\s+status|status)\s*:?(?:\*\*)?\s*:?\s*(.+)$/gim;
const UNABLE_TO_COMPLETE = /\b(?:i was unable to complete|unable to complete the assigned task)\b/i;
const UNMET_ACCEPTANCE = /\bacceptance criteria\b.{0,80}\b(?:unmet|not met|not satisfied)\b/i;
const REQUIRED_ITEM_MISSING = /\brequired\b.{0,100}\bnot\s+(?:created|added|written|implemented|completed|done|executed)\b/i;
const PENDING_ACTION = /\b(?:let me|i(?:'ll| will)|i am going to)\s+(?:now\s+)?(?:inspect|review|look|create|implement|run|test|check|investigate|write|add|fix|build)\b/i;

const ANDROID_TEAM_ID = '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9';
const CODE_EXTENSION = /\.(?:js|mjs|cjs|ts|tsx|kt|java|py|sql|gradle|kts)$/i;
const PATCH_EXTENSION = /\.(?:patch|diff)$/i;

function allowedRepositorySourcePath(teamId, path) {
  if (typeof path !== 'string') return false;
  if (teamId === ANDROID_TEAM_ID) {
    return /^(?:app\/src\/(?:main|test|androidTest)\/|app\/build\.gradle\.kts$|(?:build|settings)\.gradle\.kts$|gradle\.properties$)/.test(path);
  }
  return /^(?:api\/|autopolis-intelligence-v2\/|test\/|supabase\/|render-worker\/|server\.js$|task-runner\.js$|team-dispatch\.js$|agent-run\.js$|agent-tools\.js$|agent-finalizer\.js$|agent-completion\.js$)/.test(path);
}

function isTestArtifactPath(task, path) {
  if (typeof path !== 'string') return false;
  if (task?.team_id === ANDROID_TEAM_ID) return /^app\/src\/(?:test|androidTest)\//.test(path);
  return /^test\//.test(path);
}

function containsTestCode(content) {
  return typeof content === 'string'
    && /(?:\btest\s*\(|\bdescribe\s*\(|\bit\s*\(|@Test\b|\bfun\s+test[A-Z_]|\bdef\s+test_)/i.test(content);
}

function hasPatchArtifact(task, file) {
  if (typeof file?.path !== 'string'
    || !/^patches\/(?:android|memory|intelligence|vyom-factory|integration)\//.test(file.path)
    || !PATCH_EXTENSION.test(file.path)
    || Number(file.size_bytes) < 200
    || typeof file.content !== 'string') return false;
  const lines = file.content.split(/\r?\n/);
  const changedPaths = lines
    .filter(line => line.startsWith('+++ b/') || line.startsWith('diff --git '))
    .map(line => line.replace(/^\+\+\+ b\//, '').replace(/^diff --git a\/([^ ]+) b\//, '$1'));
  const sourceChanged = changedPaths.some(path =>
    allowedRepositorySourcePath(task?.team_id, path)
      && !isTestArtifactPath(task, path)
      && CODE_EXTENSION.test(path)
  );
  const testChanged = changedPaths.some(path =>
    allowedRepositorySourcePath(task?.team_id, path) && isTestArtifactPath(task, path)
  );
  const addedTestCode = lines.some(line =>
    line.startsWith('+') && !line.startsWith('+++') && containsTestCode(line.slice(1))
  );
  return sourceChanged && testChanged && addedTestCode;
}

function hasRepositorySourceArtifact(task, file) {
  return allowedRepositorySourcePath(task?.team_id, file?.path)
    && !isTestArtifactPath(task, file.path)
    && CODE_EXTENSION.test(file.path)
    && Number(file.size_bytes) >= 100
    && typeof file.content === 'string'
    && file.content.trim().length >= 20;
}

function hasTestFileArtifact(task, file) {
  return allowedRepositorySourcePath(task?.team_id, file?.path)
    && isTestArtifactPath(task, file.path)
    && CODE_EXTENSION.test(file.path)
    && Number(file.size_bytes) >= 80
    && containsTestCode(file.content);
}

export function isExplicitlyIncomplete(output) {
  if (typeof output !== 'string' || !output.trim()) return false;
  const statuses = [...output.matchAll(STATUS_LINE)];
  if (statuses.length) {
    const finalStatus = statuses.at(-1)[1].trim();
    if (!/^complete(?:\b|$)/i.test(finalStatus)) return true;
  }
  return UNABLE_TO_COMPLETE.test(output)
    || UNMET_ACCEPTANCE.test(output)
    || REQUIRED_ITEM_MISSING.test(output)
    || PENDING_ACTION.test(output);
}

export function hasCodeDeliverableEvidence({ task, output, fileManifest } = {}) {
  if (task?.deliverable_type !== 'code') return true;
  const text = typeof output === 'string' ? output : '';
  const files = Array.isArray(fileManifest) ? fileManifest : [];
  const hasSource = files.some(file => hasRepositorySourceArtifact(task, file));
  const hasTest = files.some(file => hasTestFileArtifact(task, file));
  const hasPatch = files.some(file => hasPatchArtifact(task, file));
  return (hasSource && hasTest) || hasPatch;
}
