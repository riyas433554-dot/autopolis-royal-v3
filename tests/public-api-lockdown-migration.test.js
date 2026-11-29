import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migrationPath = new URL('../supabase/migrations/20261129150000_public_api_lockdown.sql', import.meta.url);

test('public API lockdown enables RLS and explicit client deny policies for every public table', async () => {
  const sql = (await readFile(migrationPath, 'utf8')).toLowerCase();
  assert.match(sql, /enable row level security/);
  assert.match(sql, /as restrictive for all to anon, authenticated/);
  assert.match(sql, /using\s*\(false\)\s*with check\s*\(false\)/);
});

test('public API lockdown removes client table, sequence, and function privileges', async () => {
  const sql = (await readFile(migrationPath, 'utf8')).toLowerCase();
  assert.match(sql, /revoke all on all tables in schema public from anon, authenticated/);
  assert.match(sql, /revoke all on all sequences in schema public from anon, authenticated/);
  assert.match(sql, /revoke execute on all functions in schema public from public, anon, authenticated/);
});

test('server service_role retains backend access and future public objects default to private', async () => {
  const sql = (await readFile(migrationPath, 'utf8')).toLowerCase();
  assert.match(sql, /grant all privileges on all tables in schema public to service_role/);
  assert.match(sql, /grant all privileges on all sequences in schema public to service_role/);
  assert.match(sql, /grant execute on all functions in schema public to service_role/);
  assert.match(sql, /alter default privileges in schema public revoke all on tables from anon, authenticated/);
  assert.match(sql, /alter default privileges in schema public revoke execute on functions from public, anon, authenticated/);
});
