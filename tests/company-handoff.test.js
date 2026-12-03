import test from 'node:test';
import assert from 'node:assert/strict';

function queryBuilder(resolveResult) {
  let operation = 'select';
  let payload = null;
  const filters = [];
  const query = {
    select() { return query; },
    eq(key, value) { filters.push([key, value]); return query; },
    in(key, values) { filters.push([key, values]); return query; },
    update(value) { operation = 'update'; payload = value; return query; },
    maybeSingle() { return Promise.resolve(resolveResult(operation, filters, payload)); },
    single() { return Promise.resolve(resolveResult(operation, filters, payload)); },
    then(resolve, reject) {
      return Promise.resolve(resolveResult(operation, filters, payload)).then(resolve, reject);
    },
  };
  return query;
}

test('QC submit validates JSONB acceptance criteria and records a versioned handoff', async t => {
  const keys = ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'];
  const previous = new Map(keys.map(key => [key, process.env[key]]));
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  t.after(() => {
    for (const key of keys) {
      if (previous.get(key) === undefined) delete process.env[key];
      else process.env[key] = previous.get(key);
    }
  });

  const { default: supabase } = await import('../api/db-client.js');
  const { default: handler } = await import('../api/company-handoff.js');
  const originalFrom = supabase.from;
  const originalGetUser = supabase.auth.getUser;

  const edge = {
    id: 100,
    task_id: 6,
    depends_on_task_id: 5,
    handoff_status: 'pending',
    acceptance_criteria: ['approved deliverable'],
  };
  const producerTask = { id: 5, status: 'done', company_id: 16 };
  const reviewer = { id: 1 };
  let savedUpdate = null;

  supabase.auth.getUser = async () => ({
    data: { user: { id: '11111111-1111-4111-8111-111111111111', email: 'qc@example.test' } },
    error: null,
  });
  supabase.from = table => queryBuilder((operation, filters, payload) => {
    if (table === 'tasks' && operation === 'select') return { data: producerTask, error: null };
    if (table === 'company_handoff_reviewers' && operation === 'select') return { data: reviewer, error: null };
    if (table === 'task_dependencies' && operation === 'update') {
      savedUpdate = payload;
      return { data: { ...edge, ...payload }, error: null };
    }
    if (table === 'task_dependencies' && operation === 'select') {
      if (filters.some(([key]) => key === 'id')) return { data: edge, error: null };
      return { data: [], error: null };
    }
    throw new Error('Unexpected query: ' + table + ' ' + operation);
  });

  t.after(() => {
    supabase.from = originalFrom;
    supabase.auth.getUser = originalGetUser;
  });

  const res = {
    statusCode: 200,
    payload: null,
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
    end() { return this; },
  };

  await handler({
    method: 'POST',
    headers: { authorization: 'Bearer test-user-access-token' },
    body: {
      action: 'submit',
      dependency_id: 100,
      artifact_uri: 'https://example.test/deliverable.zip',
      artifact_version: 1,
      artifact_sha256: 'a'.repeat(64),
      spec_version: 'v1',
      qc_evidence: { checks: [{ name: 'artifact-integrity', passed: true }] },
    },
  }, res);

  assert.equal(res.statusCode, 200, JSON.stringify(res.payload));
  assert.equal(savedUpdate?.handoff_status, 'submitted');
  assert.deepEqual(savedUpdate?.qc_evidence?.checks, [{ name: 'artifact-integrity', passed: true }]);
  assert.equal(res.payload?.downstream_invalidated, true);

  // An accepted handoff must only be reopened after an explicit stale/rejected transition.
  edge.handoff_status = 'accepted';
  savedUpdate = null;
  const acceptedRes = {
    statusCode: 200,
    payload: null,
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
    end() { return this; },
  };
  await handler({
    method: 'POST',
    headers: { authorization: 'Bearer test-user-access-token' },
    body: {
      action: 'submit',
      dependency_id: 100,
      artifact_uri: 'https://example.test/new-deliverable.zip',
      artifact_version: 2,
      artifact_sha256: 'b'.repeat(64),
      spec_version: 'v2',
      qc_evidence: { checks: [{ name: 'artifact-integrity', passed: true }] },
    },
  }, acceptedRes);
  assert.equal(acceptedRes.statusCode, 409, JSON.stringify(acceptedRes.payload));
  assert.equal(savedUpdate, null, 'accepted handoff must not be overwritten');
});
