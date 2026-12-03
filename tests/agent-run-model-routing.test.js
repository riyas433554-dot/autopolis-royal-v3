import test from 'node:test';
import assert from 'node:assert/strict';

function queryResult(data) {
  const result = { data, error: null };
  const query = {
    select() { return query; },
    eq() { return query; },
    in() { return query; },
    order() { return query; },
    limit() { return query; },
    maybeSingle: async () => result,
    single: async () => result,
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
  };
  return query;
}

test('agent run uses the assigned task model before atomically claiming the task', async t => {
  const keys = [
    'NEXT_PUBLIC_SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN',
    'NVIDIA_API_KEY',
    'AUTOPOLIS_NVIDIA_ACCESS',
    'AUTOPOLIS_NVIDIA_MODEL',
    'AUTOPOLIS_LLM_API_KEY',
    'AUTOPOLIS_LLM_MODEL',
    'AUTOPOLIS_LLM_BASE_URL',
    'AUTOPOLIS_OPENAI_COMPAT_API_KEY',
    'AUTOPOLIS_OPENAI_COMPAT_BASE_URL',
    'AUTOPOLIS_OPENAI_COMPAT_MODELS',
    'AUTOPOLIS_LLM_ALLOWED_HOSTS',
    'AUTOPOLIS_AGENT_MODEL_ASSIGNMENTS',
    'AUTOPOLIS_LLM_MAX_TOKENS',
  ];
  const previous = new Map(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: 'https://test.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
    AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN: 'owner-test-token',
    NVIDIA_API_KEY: 'nvidia-test-key',
    AUTOPOLIS_OPENAI_COMPAT_API_KEY: 'qwen-test-key',
    AUTOPOLIS_OPENAI_COMPAT_BASE_URL: 'https://qwen.example/v1/chat/completions',
    AUTOPOLIS_LLM_ALLOWED_HOSTS: 'qwen.example',
    AUTOPOLIS_OPENAI_COMPAT_MODELS: JSON.stringify([
      { provider: 'qwen', model: 'Qwen-Coder', tasks: ['coding'], modelType: 'open-weight', access: 'configured' },
    ]),
    AUTOPOLIS_AGENT_MODEL_ASSIGNMENTS: JSON.stringify({ '7': 'Qwen-Coder' }),
    AUTOPOLIS_LLM_MAX_TOKENS: '2048',
  });

  t.after(() => {
    for (const key of keys) {
      if (previous.get(key) === undefined) delete process.env[key];
      else process.env[key] = previous.get(key);
    }
  });

  const { default: supabase } = await import('../api/db-client.js');
  const { default: handler } = await import('../api/agent-run.js');
  const originalFrom = supabase.from;
  const originalRpc = supabase.rpc;

  const task = {
    id: 10,
    title: 'Write a small code module',
    description: 'Implement a coding task.',
    task_type: 'coding',
    deliverable_type: 'report',
    status: 'queued',
    priority: 'medium',
    created_at: '2026-12-03T00:00:00.000Z',
    company_id: null,
    assigned_agent_id: null,
    building_slug: 'research-lab',
  };
  const agent = {
    id: 7,
    name: 'Test Coder',
    role: 'Coder',
    department: 'Engineering',
    building_slug: 'research-lab',
    status: 'idle',
  };
  const profile = {
    id: 70,
    agent_id: 7,
    lifecycle_status: 'city_staff',
    role_template_id: null,
    source_repo: null,
    source_agent_key: null,
    assigned_building_slug: 'research-lab',
  };

  let claimArgs = null;
  supabase.from = table => {
    const rows = {
      tasks: task,
      agents: agent,
      task_dependencies: [],
      agent_lifecycle_profiles: profile,
    };
    assert.ok(Object.hasOwn(rows, table), 'unexpected table query: ' + table);
    return queryResult(rows[table]);
  };
  supabase.rpc = async (name, args) => {
    if (name === 'recover_stale_agent_tasks') return { data: null, error: null };
    if (name === 'claim_agent_task') {
      claimArgs = args;
      return { data: { claimed: false }, error: null };
    }
    throw new Error('Unexpected RPC: ' + name);
  };

  t.after(() => {
    supabase.from = originalFrom;
    supabase.rpc = originalRpc;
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
    headers: { authorization: 'Bearer owner-test-token' },
    body: { task_id: 10, agent_id: 7 },
  }, res);

  assert.equal(res.statusCode, 409, JSON.stringify(res.payload));
  assert.equal(claimArgs?.p_model, 'Qwen-Coder');
  assert.equal(claimArgs?.p_provider, 'qwen.example');
});
