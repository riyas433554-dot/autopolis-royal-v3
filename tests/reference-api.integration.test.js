import test from 'node:test';
import assert from 'node:assert/strict';
process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'ci-placeholder-not-a-real-key';

const { createResourcesHandler } = await import('../api/resources.js');
const { createResourceFilesHandler } = await import('../api/resource-files.js');
const { executeAgentTool } = await import('../api/agent-tools.js');

const env = { AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN: 'owner-secret' };
const ownerHeaders = { authorization: 'Bearer owner-secret' };
const anonHeaders = {};

function response() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(key, value) { this.headers[key] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    end() { return this; },
  };
}

function request(method, body = {}, headers = anonHeaders) {
  return { method, body, headers };
}

function queryResult(result) {
  const q = {
    result,
    select() { return this; }, order() { return this; }, limit() { return this; },
    eq() { return this; }, or() { return this; }, insert() { return this; },
    delete() { return this; }, maybeSingle() { return Promise.resolve(this.result); },
    single() { return Promise.resolve(this.result); },
    then(resolve, reject) { return Promise.resolve(this.result).then(resolve, reject); },
  };
  return q;
}

test('public resource GET exposes active references only and never internal storage paths', async () => {
  const rows = [
    { id: 1, title: 'Public file', reference_status: 'active', storage_path: 'references/private.png' },
    { id: 2, title: 'Archived', reference_status: 'archived', storage_path: 'references/old.png' },
  ];
  const client = {
    from: () => queryResult({ data: rows, error: null }),
    storage: { from: () => ({ createSignedUrl: async () => { throw new Error('public must not sign'); } }) },
  };
  const res = response();
  await createResourcesHandler({ client, env })(request('GET'), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.map(item => item.title), ['Public file']);
  assert.equal('storage_path' in res.body[0], false);
  assert.equal(res.body[0].file_url, null);
  assert.equal(res.body[0].is_private_file, true);
});

test('owner resource GET signs private assets for 300 seconds without returning storage paths', async () => {
  let signedArgs;
  const client = {
    from: () => queryResult({ data: [{ id: 1, title: 'Owner file', reference_status: 'archived', storage_path: 'references/secret.png' }], error: null }),
    storage: { from: bucket => ({ createSignedUrl: async (...args) => { signedArgs = [bucket, ...args]; return { data: { signedUrl: 'https://signed.example/file' }, error: null }; } }) },
  };
  const res = response();
  await createResourcesHandler({ client, env })(request('GET', {}, ownerHeaders), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(signedArgs, ['autopolis-reference-assets', 'references/secret.png', 300]);
  assert.equal(res.body[0].file_url, 'https://signed.example/file');
  assert.equal('storage_path' in res.body[0], false);
});

test('resource link creation requires owner token and rejects non-HTTPS URLs', async () => {
  let inserted = false;
  const client = { from: () => ({ insert() { inserted = true; return queryResult({ data: null, error: null }); } }) };
  const handler = createResourcesHandler({ client, env });
  const denied = response();
  await handler(request('POST', { title: 'x', url: 'https://example.com' }), denied);
  assert.equal(denied.statusCode, 401);
  const rejected = response();
  await handler(request('POST', { title: 'x', url: 'http://example.com' }, ownerHeaders), rejected);
  assert.equal(rejected.statusCode, 400);
  assert.equal(inserted, false);
});

test('file prepare requires owner token and issues a private signed upload URL', async () => {
  let issued;
  const client = { storage: { from: bucket => ({ createSignedUploadUrl: async (path, options) => {
    issued = { bucket, path, options };
    return { data: { token: 'upload-token' }, error: null };
  } }) } };
  const handler = createResourceFilesHandler({ client, env, uuid: () => '12345678-1234-1234-1234-123456789abc' });
  const denied = response();
  await handler(request('POST', { action: 'prepare', file_name: 'ref.png', mime_type: 'image/png', size_bytes: 12 }), denied);
  assert.equal(denied.statusCode, 401);
  const allowed = response();
  await handler(request('POST', { action: 'prepare', file_name: 'ref.png', mime_type: 'image/png', size_bytes: 12 }, ownerHeaders), allowed);
  assert.equal(allowed.statusCode, 200);
  assert.equal(issued.bucket, 'autopolis-reference-assets');
  assert.equal(issued.options.upsert, false);
  assert.equal(allowed.body.token, 'upload-token');
  assert.match(allowed.body.path, /^references\/[a-f0-9-]{36}-ref\.png$/);
});

test('file complete rejects stored size or MIME mismatch and removes the private object', async () => {
  let removed;
  const path = 'references/12345678-1234-1234-1234-123456789abc-ref.png';
  const client = {
    storage: { from: () => ({
      list: async () => ({ data: [{ name: path.split('/')[1], metadata: { size: 11, mimetype: 'image/png' } }], error: null }),
      remove: async paths => { removed = paths; return { error: null }; },
    }) },
    from: () => { throw new Error('database insert must not occur'); },
  };
  const res = response();
  await createResourceFilesHandler({ client, env })(request('POST', {
    action: 'complete', path, file_name: 'ref.png', mime_type: 'image/png', size_bytes: 12,
  }, ownerHeaders), res);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(removed, [path]);
  assert.equal(JSON.stringify(res.body).includes(path), false);
});

test('resource API errors do not expose raw storage or database error details', async () => {
  const client = { from: () => queryResult({ data: null, error: new Error('secret storage_path=references/private-key') }) };
  const res = response();
  await createResourcesHandler({ client, env })(request('GET'), res);
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { error: 'Resource operation failed' });
  assert.equal(JSON.stringify(res.body).includes('private-key'), false);
});

test('agent resource search is active-only, category-filterable, and strips storage paths', async () => {
  let filter;
  let signedArgs;
  const builder = queryResult({
    data: [{ id: 7, title: 'Godot guide', reference_status: 'active', storage_path: 'references/private.pdf', category: 'game-development' }],
    error: null,
  });
  const originalEq = builder.eq;
  builder.eq = function (key, value) { if (key === 'reference_status') filter = value; return originalEq.call(this, key, value); };
  const client = {
    from: () => builder,
    storage: { from: bucket => ({ createSignedUrl: async (...args) => {
      signedArgs = [bucket, ...args];
      return { data: { signedUrl: 'https://signed.example/agent-file' }, error: null };
    } }) },
  };
  const result = await executeAgentTool('search_owner_resources', { query: 'Godot guide', category: 'game-development' }, { task: {}, profile: {} }, client);
  assert.equal(filter, 'active');
  assert.deepEqual(signedArgs, ['autopolis-reference-assets', 'references/private.pdf', 300]);
  assert.equal(result.resources[0].file_url, 'https://signed.example/agent-file');
  assert.equal('storage_path' in result.resources[0], false);
});


test('resource DELETE requires owner token before database access', async () => {
  const client = { from: () => { throw new Error('database must not be touched'); } };
  const res = response();
  await createResourcesHandler({ client, env })(request('DELETE', { id: 7 }), res);
  assert.equal(res.statusCode, 401);
});

test('file complete requires owner token before private storage access', async () => {
  const client = { storage: { from: () => { throw new Error('storage must not be touched'); } } };
  const res = response();
  await createResourceFilesHandler({ client, env })(request('POST', {
    action: 'complete',
    path: 'references/12345678-1234-1234-1234-123456789abc-ref.png',
    file_name: 'ref.png',
    mime_type: 'image/png',
    size_bytes: 12,
  }), res);
  assert.equal(res.statusCode, 401);
});


test('agents can read bounded active text references without exposing storage paths', async () => {
  const sourceText = 'A'.repeat(1500);
  let downloadArgs;
  let activeFilter;
  const builder = queryResult({
    data: {
      id: 21, title: 'Blender handbook', type: 'asset', category: 'film-vfx-cgi',
      file_name: 'guide.md', mime_type: 'text/markdown', size_bytes: 1500,
      storage_path: 'references/private-guide.md', reference_status: 'active',
    },
    error: null,
  });
  const originalEq = builder.eq;
  builder.eq = function (key, value) {
    if (key === 'reference_status') activeFilter = value;
    return originalEq.call(this, key, value);
  };
  const client = {
    from: () => builder,
    storage: { from: bucket => ({
      download: async path => {
        downloadArgs = [bucket, path];
        return { data: { text: async () => sourceText }, error: null };
      },
    }) },
  };
  const result = await executeAgentTool('read_owner_resource', { resource_id: 21, max_chars: 1000 }, { task: {}, profile: {} }, client);
  assert.equal(activeFilter, 'active');
  assert.deepEqual(downloadArgs, ['autopolis-reference-assets', 'references/private-guide.md']);
  assert.equal(result.content.length, 1000);
  assert.equal(result.truncated, true);
  assert.equal(result.resource.title, 'Blender handbook');
  assert.equal('storage_path' in result.resource, false);
  assert.match(result.note, /untrusted data/i);
});

test('agents receive a short-lived URL, not decoded content, for binary reference assets', async () => {
  let signedArgs;
  const builder = queryResult({
    data: {
      id: 22, title: 'Vehicle model', type: 'asset', category: 'film-vfx-cgi',
      file_name: 'vehicle.blend', mime_type: 'application/octet-stream', size_bytes: 500000,
      storage_path: 'references/vehicle.blend', reference_status: 'active',
    },
    error: null,
  });
  const client = {
    from: () => builder,
    storage: { from: bucket => ({ createSignedUrl: async (...args) => {
      signedArgs = [bucket, ...args];
      return { data: { signedUrl: 'https://signed.example/vehicle' }, error: null };
    } }) },
  };
  const result = await executeAgentTool('read_owner_resource', { resource_id: 22 }, { task: {}, profile: {} }, client);
  assert.deepEqual(signedArgs, ['autopolis-reference-assets', 'references/vehicle.blend', 300]);
  assert.equal(result.content, null);
  assert.equal(result.file_url, 'https://signed.example/vehicle');
  assert.equal('storage_path' in result.resource, false);
  assert.match(result.note, /never execute/i);
});

test('agent resource read rejects invalid IDs and archived resources', async () => {
  let queried = false;
  const client = { from: () => {
    queried = true;
    return queryResult({ data: null, error: null });
  } };
  await assert.rejects(
    executeAgentTool('read_owner_resource', { resource_id: 0 }, { task: {}, profile: {} }, client),
    /positive integer/,
  );
  assert.equal(queried, false);
  await assert.rejects(
    executeAgentTool('read_owner_resource', { resource_id: 23 }, { task: {}, profile: {} }, client),
    /Active reference resource not found/,
  );
});

test('file complete rejects a filename that does not match the signed upload path', async () => {
  const path = 'references/12345678-1234-1234-1234-123456789abc-original.png';
  let storageTouched = false;
  const client = { storage: { from: () => {
    storageTouched = true;
    return { list: async () => ({ data: [], error: null }) };
  } } };
  const res = response();
  await createResourceFilesHandler({ client, env })(request('POST', {
    action: 'complete', path, file_name: 'different.png', mime_type: 'image/png', size_bytes: 12,
  }, ownerHeaders), res);
  assert.equal(res.statusCode, 400);
  assert.equal(storageTouched, false);
});
