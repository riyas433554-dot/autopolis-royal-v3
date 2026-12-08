const STATUS_LINE = /^\s*(?:\*\*)?(?:completion\s+status|status)\s*:?(?:\*\*)?\s*:?\s*(.+)$/gim;
const UNABLE_TO_COMPLETE = /\b(?:i was unable to complete|unable to complete the assigned task)\b/i;
const UNMET_ACCEPTANCE = /\bacceptance criteria\b.{0,80}\b(?:unmet|not met|not satisfied)\b/i;
const REQUIRED_ITEM_MISSING = /\brequired\b.{0,100}\bnot\s+(?:created|added|written|implemented|completed|done|executed)\b/i;
const PENDING_ACTION = /\b(?:let me|i(?:'ll| will)|i am going to)\s+(?:now\s+)?(?:inspect|review|look|create|implement|run|test|check|investigate|write|add|fix|build|produce|deliver|summarize|prepare|generate|diagnose|analyze)\b/i;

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

function patchChangedPaths(file) {
  if (typeof file?.path !== 'string'
    || !/^patches\/(?:android|memory|intelligence|vyom-factory|integration)\//.test(file.path)
    || !PATCH_EXTENSION.test(file.path)
    || Number(file.size_bytes) < 200
    || typeof file.content !== 'string') return [];
  const lines = file.content.split(/\r?\n/);
  if (!lines.some(line => line.startsWith('--- a/')) || !lines.some(line => line.startsWith('+++ b/'))) return [];
  return lines
    .filter(line => line.startsWith('+++ b/') || line.startsWith('diff --git '))
    .map(line => line.replace(/^\+\+\+ b\//, '').replace(/^diff --git a\/([^ ]+) b\//, '$1'));
}

function hasSourcePatchArtifact(task, file) {
  return patchChangedPaths(file).some(path =>
    allowedRepositorySourcePath(task?.team_id, path)
      && !isTestArtifactPath(task, path)
      && CODE_EXTENSION.test(path)
  );
}

function hasPatchArtifact(task, file) {
  const changedPaths = patchChangedPaths(file);
  if (!changedPaths.length || typeof file.content !== 'string') return false;
  const lines = file.content.split(/\r?\n/);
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

export function hasRequiredReportEvidence({ task, fileManifest } = {}) {
  if (task?.deliverable_type !== 'report') return true;
  const description = typeof task.description === 'string' ? task.description : '';
  if (!/\bwrite_artifact_file\b/i.test(description)) return true;
  const files = Array.isArray(fileManifest) ? fileManifest : [];
  return files.some(file =>
    typeof file?.path === 'string'
      && /^reports\//.test(file.path)
      && Number(file.size_bytes) >= 100
  );
}

export function hasCodeDeliverableEvidence({ task, fileManifest } = {}) {
  if (task?.deliverable_type !== 'code') return true;
  const files = Array.isArray(fileManifest) ? fileManifest : [];
  const hasSource = files.some(file => hasRepositorySourceArtifact(task, file));
  const hasTest = files.some(file => hasTestFileArtifact(task, file));
  const hasSourcePatch = files.some(file => hasSourcePatchArtifact(task, file));
  const hasPatch = files.some(file => hasPatchArtifact(task, file));
  return (hasSource && hasTest) || (hasSourcePatch && hasTest) || hasPatch;
}


function inspectToolResults(messages) {
  const toolNames = new Map();
  for (const message of Array.isArray(messages) ? messages : []) {
    if (message?.role !== 'assistant' || !Array.isArray(message.tool_calls)) continue;
    for (const call of message.tool_calls) {
      if (call?.id && call?.function?.name) toolNames.set(call.id, call.function.name);
    }
  }

  const operations = [];
  const writtenPaths = new Set();
  for (const message of Array.isArray(messages) ? messages : []) {
    if (message?.role !== 'tool') continue;
    const toolName = toolNames.get(message.tool_call_id) || 'tool';
    let result;
    try {
      result = JSON.parse(String(message.content || '{}'));
    } catch {
      result = { ok: false, error: 'Tool returned a non-JSON result' };
    }
    if (result?.ok === true) {
      if (toolName === 'write_artifact_file' && typeof result.path === 'string') {
        writtenPaths.add(result.path);
      }
      operations.push({ toolName, status: 'succeeded', path: typeof result.path === 'string' ? result.path : '' });
    } else {
      operations.push({
        toolName,
        status: 'failed',
        error: String(result?.error || 'Tool operation failed').slice(0, 240),
      });
    }
  }
  return { operations, writtenPaths };
}

export function getCurrentRunArtifactFiles({ messages, fileManifest } = {}) {
  const { writtenPaths } = inspectToolResults(messages);
  return (Array.isArray(fileManifest) ? fileManifest : [])
    .filter(file => writtenPaths.has(file?.path));
}

export function buildDeterministicFallback({ task, messages, fileManifest } = {}) {
  const { operations } = inspectToolResults(messages);
  const files = getCurrentRunArtifactFiles({ messages, fileManifest });

  if (task?.deliverable_type === 'report' && !hasRequiredReportEvidence({ task, fileManifest: files })) return '';

  if (task?.deliverable_type === 'code') {
    if (!hasCodeDeliverableEvidence({ task, output: '', fileManifest: files })) return '';
    return [
      '## Recorded implementation artifacts',
      'The model returned no usable final summary. This deterministic handoff was generated from successful artifact-write tool results.',
      ...files.map(file => '- ' + file.path + ' (' + file.size_bytes + ' bytes)'),
      'Source and regression-test evidence is present in these private task artifacts. No test or build execution is claimed by this fallback.',
    ].join('\n');
  }

  if (!operations.length) return '';
  return [
    '## Recorded execution evidence',
    'The model returned no usable final summary. This deterministic handoff lists tool operations actually recorded during this run.',
    ...operations.map(operation => operation.status === 'succeeded'
      ? '- ' + operation.toolName + ': succeeded' + (operation.path ? ' — ' + operation.path : '')
      : '- ' + operation.toolName + ': failed — ' + operation.error),
    'This summary does not claim tests, builds, repository commits, or outcomes that are not present in the tool results.',
  ].join('\n');
}
