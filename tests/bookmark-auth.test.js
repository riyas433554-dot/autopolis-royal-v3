import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveBookmarkOwner } from '../api/bookmark-auth.js';

test('keeps requests without an Authorization header in the guest bookmark scope', async () => {
  const result = await resolveBookmarkOwner({ headers: {}, query: { user_email: 'attacker@example.com' }, body: { user_email: 'attacker@example.com' } }, {});
  assert.deepEqual(result, { ok: true, owner: 'guest', status: 200 });
});

test('uses only the email from a verified Supabase user, normalized for storage', async () => {
  const result = await resolveBookmarkOwner(
    { headers: { authorization: 'Bearer valid-token' }, query: { user_email: 'victim@example.com' }, body: { user_email: 'victim@example.com' } },
    { auth: { async getUser(token) {
      assert.equal(token, 'valid-token');
      return { data: { user: { id: 'auth-user-1', email: 'Actual.User@Example.com', email_confirmed_at: '2026-01-01T00:00:00Z' } }, error: null };
    } } },
  );
  assert.deepEqual(result, { ok: true, owner: 'Actual.User@Example.com', status: 200 });
});

test('does not fall back to guest when a supplied bearer token is invalid', async () => {
  const result = await resolveBookmarkOwner(
    { headers: { authorization: 'Bearer expired-token' } },
    { auth: { async getUser() { return { data: { user: null }, error: { status: 401, name: 'AuthApiError' } }; } } },
  );
  assert.deepEqual(result, { ok: false, owner: null, status: 401, error: 'invalid_token' });
});

test('fails closed when Supabase Auth is unavailable', async () => {
  const result = await resolveBookmarkOwner(
    { headers: { authorization: 'Bearer valid-token' } },
    { auth: { async getUser() { throw new Error('network down'); } } },
  );
  assert.deepEqual(result, { ok: false, owner: null, status: 503, error: 'auth_unavailable' });
});

test('requires a confirmed email for authenticated email-keyed bookmarks', async () => {
  for (const user of [
    { id: 'auth-user-1' },
    { id: 'auth-user-1', email: 'unconfirmed@example.com' },
    { id: 'auth-user-1', email: 'unconfirmed@example.com', email_confirmed_at: null },
  ]) {
    const result = await resolveBookmarkOwner(
      { headers: { authorization: 'Bearer valid-token' } },
      { auth: { async getUser() { return { data: { user }, error: null }; } } },
    );
    assert.deepEqual(result, { ok: false, owner: null, status: 403, error: 'verified_email_required' });
  }
});

test('rejects malformed Authorization headers instead of treating them as guests', async () => {
  const result = await resolveBookmarkOwner(
    { headers: { authorization: 'Basic abc' } },
    {},
  );
  assert.deepEqual(result, { ok: false, owner: null, status: 401, error: 'invalid_authorization' });
});
