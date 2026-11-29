import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const migrationPath = new URL('../supabase/migrations/20261129150000_public_api_lockdown.sql', import.meta.url);
const sourceRoot = new URL('../src/', import.meta.url);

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
  assert.match(sql, /alter default privileges revoke execute on functions from public/);
  assert.match(sql, /alter default privileges in schema public\\s+revoke all on tables from anon, authenticated/);
  assert.match(sql, /alter default privileges in schema public\\s+revoke all on sequences from anon, authenticated/);
  assert.match(sql, /alter default privileges in schema public\\s+grant all on tables to service_role/);
  assert.match(sql, /alter default privileges for role supabase_admin revoke execute on functions from public/);
  assert.match(sql, /alter default privileges for role supabase_admin in schema public\\s+revoke all on tables from anon, authenticated/);
  assert.match(sql, /alter default privileges for role supabase_admin in schema public\\s+grant all on tables to service_role/);
});

test('browser source does not query or mutate public tables directly through Supabase', async () => {
  async function collectFiles(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const nested = await Promise.all(entries.map(async entry => {
      const path = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
      return entry.isDirectory() ? collectFiles(path) : /\.(?:tsx?|jsx?)$/.test(entry.name) ? [path] : [];
    }));
    return nested.flat();
  }

  const files = await collectFiles(sourceRoot);
  const violations = [];
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    if (/\bsupabase\s*\.\s*(?:from|rpc)\s*\(/.test(source) ||
        /\bsupabase\s*\.\s*storage\s*\.\s*from\s*\(/.test(source)) {
      violations.push(file.pathname);
    }
  }
  assert.deepEqual(violations, [], 'Browser data access must go through the authenticated backend API, not direct Supabase table/RPC calls');
});
