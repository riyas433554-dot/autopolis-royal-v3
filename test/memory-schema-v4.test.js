import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const up = readFileSync(new URL('../openspec/migrations/v4_memory_schema/up.sql', import.meta.url), 'utf8');
const rollback = readFileSync(new URL('../openspec/migrations/v4_memory_schema/rollback.sql', import.meta.url), 'utf8');

test('up migration creates all memory lifecycle tables', () => {
  for (const table of ['memory_sources', 'agent_memories', 'memory_audit_events', 'memory_embedding_metadata', 'memory_idempotency']) {
    assert.match(up, new RegExp('create table public\\.' + table, 'i'));
  }
});

test('company and agent foreign keys use the live integer key types and remain optional', () => {
  assert.match(up, /company_id\s+integer\s+null\s+references public\.companies\s*\(id\)/i);
  assert.match(up, /agent_id\s+integer\s+null\s+references public\.agents\s*\(id\)/i);
  assert.match(up, /company_id\\s+integer\\s+null\\s+references public\\.companies\\s*\\(id\\)\\s+on delete set null/i);
  assert.match(up, /agent_id\s+integer\s+null\s+references public\.agents\s*\(id\)\s+on delete set null/i);
});

test('up migration never contains destructive rollback statements', () => {
  assert.doesNotMatch(up, /drop\s+table/i);
  assert.doesNotMatch(up, /drop\s+schema/i);
});

test('all memory tables enable RLS and client access remains closed by default', () => {
  for (const table of ['memory_sources', 'agent_memories', 'memory_audit_events', 'memory_embedding_metadata', 'memory_idempotency']) {
    assert.match(up, new RegExp('alter table public\\.' + table + '\\s+enable row level security', 'i'));
  }
  assert.doesNotMatch(up, /create policy/i);
  assert.match(up, /revoke all[\s\S]*?from public, anon, authenticated/i);
  assert.match(up, /grant all[\s\S]*?to service_role/i);
});

test('rollback script drops memory tables in reverse dependency order', () => {
  assert.match(rollback, /drop table[\s\S]*?memory_idempotency/i);
  assert.match(rollback, /drop table[\s\S]*?agent_memories/i);
  assert.match(rollback, /drop table[\s\S]*?memory_sources/i);
});


test('memory rows include confidence, provenance, lifecycle, retention and soft-delete fields', () => {
  assert.match(up, /confidence\s+numeric\(3,2\)/i);
  assert.match(up, /provenance\s+jsonb/i);
  assert.match(up, /status\s+text[\s\S]*?superseded[\s\S]*?contradicted[\s\S]*?forgotten/i);
  assert.match(up, /retention_days\s+integer/i);
  assert.match(up, /expires_at\s+timestamptz/i);
  assert.match(up, /deleted_at\s+timestamptz/i);
});

test('idempotency scope is unique by tenant, user, operation and key', () => {
  assert.match(up, /unique\s*\(\s*tenant_id\s*,\s*user_id\s*,\s*operation\s*,\s*idempotency_key\s*\)/i);
});
