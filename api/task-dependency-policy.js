const COMPLETED = new Set(['done', 'completed']);
const FAILED = new Set(['failed', 'error', 'cancelled', 'canceled']);

function normalizeId(value) {
  return value === null || value === undefined ? '' : String(value).trim();
}

export function validateTaskGraph(tasks = [], dependencies = []) {
  const errors = [];
  const taskIds = new Set();
  const orderIndex = new Map();

  for (const [index, task] of tasks.entries()) {
    const id = normalizeId(task?.id);
    if (!id) {
      errors.push({ code: 'invalid_task_id', task_index: index });
      continue;
    }
    if (taskIds.has(id)) errors.push({ code: 'duplicate_task_id', task_id: id });
    taskIds.add(id);
    orderIndex.set(id, index);
  }

  const adjacency = new Map([...taskIds].map((id) => [id, []]));
  const indegree = new Map([...taskIds].map((id) => [id, 0]));
  const seenEdges = new Set();

  for (const dependency of dependencies) {
    const taskId = normalizeId(dependency?.task_id);
    const prerequisiteId = normalizeId(dependency?.depends_on_task_id);
    if (!taskIds.has(taskId) || !taskIds.has(prerequisiteId)) {
      errors.push({ code: 'missing_task', task_id: taskId, depends_on_task_id: prerequisiteId });
      continue;
    }
    if (taskId === prerequisiteId) {
      errors.push({ code: 'self_dependency', task_id: taskId });
      continue;
    }
    const edgeKey = taskId + '\u0000' + prerequisiteId;
    if (seenEdges.has(edgeKey)) {
      errors.push({ code: 'duplicate_dependency', task_id: taskId, depends_on_task_id: prerequisiteId });
      continue;
    }
    seenEdges.add(edgeKey);
    adjacency.get(prerequisiteId).push(taskId);
    indegree.set(taskId, indegree.get(taskId) + 1);
  }

  const ready = [...taskIds].filter((id) => indegree.get(id) === 0)
    .sort((a, b) => orderIndex.get(a) - orderIndex.get(b));
  const topologicalOrder = [];
  while (ready.length) {
    const id = ready.shift();
    topologicalOrder.push(id);
    for (const downstreamId of adjacency.get(id)) {
      indegree.set(downstreamId, indegree.get(downstreamId) - 1);
      if (indegree.get(downstreamId) === 0) {
        ready.push(downstreamId);
        ready.sort((a, b) => orderIndex.get(a) - orderIndex.get(b));
      }
    }
  }
  if (topologicalOrder.length !== taskIds.size) errors.push({ code: 'cycle' });

  return { ok: errors.length === 0, errors, topological_order: topologicalOrder };
}

export function evaluateTaskReadiness(taskId, tasks = [], dependencies = []) {
  const id = normalizeId(taskId);
  const taskMap = new Map(tasks.map((task) => [normalizeId(task?.id), task]));
  if (!id || !taskMap.has(id)) return { state: 'invalid_task', blockers: [id || null] };

  const prerequisites = dependencies.filter((edge) => normalizeId(edge?.task_id) === id);
  const blockers = [];
  let hasPending = false;
  let awaitingAcceptance = false;

  for (const edge of prerequisites) {
    const prerequisiteId = normalizeId(edge?.depends_on_task_id);
    const prerequisite = taskMap.get(prerequisiteId);
    if (!prerequisite) {
      blockers.push({ task_id: prerequisiteId, reason: 'missing_task' });
      continue;
    }
    const status = String(prerequisite.status || '').toLowerCase();
    if (FAILED.has(status)) {
      blockers.push({ task_id: prerequisiteId, reason: 'failed' });
      continue;
    }
    if (!COMPLETED.has(status)) {
      hasPending = true;
      blockers.push({ task_id: prerequisiteId, reason: 'not_done' });
      continue;
    }
    if (edge.handoff_status === 'rejected') {
      blockers.push({ task_id: prerequisiteId, reason: 'handoff_rejected' });
      continue;
    }
    if (edge.handoff_status === 'stale') {
      blockers.push({ task_id: prerequisiteId, reason: 'handoff_stale' });
      continue;
    }
    if (edge.accepted !== true && edge.handoff_status !== 'accepted') {
      awaitingAcceptance = true;
      blockers.push({ task_id: prerequisiteId, reason: 'handoff_not_accepted' });
    }
  }

  if (blockers.some((blocker) => blocker.reason === 'failed' || blocker.reason === 'missing_task')) {
    return { state: 'blocked_failed', blockers };
  }
  if (blockers.some((blocker) => blocker.reason === 'handoff_rejected')) return { state: 'handoff_rejected', blockers };
  if (blockers.some((blocker) => blocker.reason === 'handoff_stale')) return { state: 'handoff_stale', blockers };
  if (hasPending) return { state: 'blocked_pending', blockers };
  if (awaitingAcceptance) return { state: 'awaiting_acceptance', blockers };
  return { state: 'ready', blockers: [] };
}

export function getDownstreamTaskIds(taskId, dependencies = []) {
  const startId = normalizeId(taskId);
  if (!startId) return [];
  const adjacency = new Map();
  for (const edge of dependencies) {
    const prerequisiteId = normalizeId(edge?.depends_on_task_id);
    const taskIdValue = normalizeId(edge?.task_id);
    if (!prerequisiteId || !taskIdValue) continue;
    if (!adjacency.has(prerequisiteId)) adjacency.set(prerequisiteId, []);
    adjacency.get(prerequisiteId).push(taskIdValue);
  }

  const reachable = new Set();
  const queue = [startId];
  while (queue.length) {
    const id = queue.shift();
    for (const downstreamId of adjacency.get(id) || []) {
      if (downstreamId === startId || reachable.has(downstreamId)) continue;
      reachable.add(downstreamId);
      queue.push(downstreamId);
    }
  }

  const indegree = new Map([...reachable].map(id => [id, 0]));
  for (const prerequisiteId of reachable) {
    for (const downstreamId of adjacency.get(prerequisiteId) || []) {
      if (reachable.has(downstreamId)) indegree.set(downstreamId, indegree.get(downstreamId) + 1);
    }
  }
  const ready = [...reachable].filter(id => indegree.get(id) === 0);
  const result = [];
  while (ready.length) {
    const id = ready.shift();
    result.push(id);
    for (const downstreamId of adjacency.get(id) || []) {
      if (!reachable.has(downstreamId)) continue;
      indegree.set(downstreamId, indegree.get(downstreamId) - 1);
      if (indegree.get(downstreamId) === 0) ready.push(downstreamId);
    }
  }
  return result;
}

export function validateArtifactEvidence(evidence = {}) {
  const errors = [];
  const url = typeof evidence.artifact_url === 'string' ? evidence.artifact_url.trim() : '';
  let isHttps = false;
  try {
    isHttps = new URL(url).protocol === 'https:';
  } catch {
    isHttps = false;
  }
  if (!isHttps) errors.push('artifact_url must be an HTTPS URL');
  if (!Number.isInteger(evidence.version) || evidence.version < 1) {
    errors.push('version must be a positive integer');
  }
  if (typeof evidence.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(evidence.sha256)) {
    errors.push('sha256 must be a 64-character hexadecimal digest');
  }
  return { ok: errors.length === 0, errors };
}


export function validateAcceptanceCriteria(criteria) {
  if (!Array.isArray(criteria) || criteria.length === 0) {
    return { ok: false, errors: ['At least one acceptance criterion is required'] };
  }
  if (criteria.some((criterion) => typeof criterion !== 'string' || !criterion.trim())) {
    return { ok: false, errors: ['Acceptance criteria must be non-empty strings'] };
  }
  return { ok: true, criteria: criteria.map((criterion) => criterion.trim()) };
}

export function validateQcChecks(checks) {
  if (!Array.isArray(checks) || checks.length === 0) {
    return { ok: false, errors: ['At least one QC check is required'] };
  }
  if (checks.some((check) =>
    !check || typeof check !== 'object' || Array.isArray(check) ||
    typeof check.name !== 'string' || !check.name.trim() ||
    check.passed !== true
  )) {
    return { ok: false, errors: ['Each QC check must have a non-empty name and passed: true'] };
  }
  return {
    ok: true,
    checks: checks.map((check) => ({ ...check, name: check.name.trim() })),
  };
}
