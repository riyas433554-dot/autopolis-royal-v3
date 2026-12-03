import test from 'node:test';
import assert from 'node:assert/strict';

function queryResult(data) {
  const result = { data, error: null };
  const query = {
    select() { return query; },
    eq() { return query; },
    maybeSingle: async () => result,
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
  };
  return query;
}

function response() {
  return {
    statusCode: 200,
    payload: null,
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
    end() { return this; },
  };
}

test('QC handoff submit accepts pending state and rejects resubmission of an accepted handoff', async t => {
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
  const originalRpc = supabase.rpc;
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
  const submissions = [];

  supabase.auth.getUser = async () => ({
    data: { user: { id: '11111111-1111-4111-8111-111111111111', email: 'qc@example.test' } },
    error: null,
  });
  supabase.from = table => {
    if (table === 'task_dependencies') return queryResult(edge);
    if (table === 'tasks') return queryResult(producerTask);
    if (table === 'company_handoff_reviewers') return queryResult(reviewer);
    throw new Error('Unexpected table query: ' + table);
  };
  supabase.rpc = async (name, args) => {
    assert.equal(name, 'submit_task_handoff');
    submissions.push(args);
    if (args.p_expected_status === 'pending') {
      return { data: { ok: true, dependency: { ...edge, handoff_status: 'submitted' } }, error: null };
    }
    return { data: { ok: false, code: 'invalid_handoff_state' }, error: null };
  };

  t.after(() => {
    supabase.from = originalFrom;
    supabase.rpc = originalRpc;
    supabase.auth.getUser = originalGetUser;
  });

  const makeRequest = () => ({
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
  });

  const pendingResponse = response();
  await handler(makeRequest(), pendingResponse);
  assert.equal(pendingResponse.statusCode, 200, JSON.stringify(pendingResponse.payload));
  assert.equal(pendingResponse.payload?.dependency?.handoff_status, 'submitted');

  edge.handoff_status = 'accepted';
  const acceptedResponse = response();
  await handler(makeRequest(), acceptedResponse);
  assert.equal(acceptedResponse.statusCode, 409, JSON.stringify(acceptedResponse.payload));
  assert.deepEqual(submissions.map(item => item.p_expected_status), ['pending', 'accepted']);
});
