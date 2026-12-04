import test from 'node:test';
import assert from 'node:assert/strict';
import { isOwnerLifecycleRequest } from '../api/owner-auth.js';

test('accepts only the exact configured owner lifecycle bearer token', () => {
  const token = 'owner-secret-token';
  assert.equal(isOwnerLifecycleRequest({ headers: { authorization: 'Bearer ' + token } }, token), true);
});

test('rejects missing, empty, or unconfigured owner lifecycle tokens', () => {
  assert.equal(isOwnerLifecycleRequest({ headers: {} }, 'owner-secret-token'), false);
  assert.equal(isOwnerLifecycleRequest({ headers: { authorization: 'Bearer owner-secret-token' } }, ''), false);
  assert.equal(isOwnerLifecycleRequest({ headers: { authorization: 'Bearer owner-secret-token' } }, undefined), false);
  assert.equal(isOwnerLifecycleRequest({ headers: { authorization: 'Bearer ' } }, 'owner-secret-token'), false);
});

test('rejects wrong, partial, malformed, and differently-cased bearer credentials', () => {
  const token = 'owner-secret-token';
  for (const authorization of [
    'Bearer wrong-token',
    'Bearer owner-secret',
    'bearer owner-secret-token',
    'Basic owner-secret-token',
    'Bearer owner-secret-token extra',
    'Bearer  owner-secret-token',
    'Bearer owner-secret-token ',
  ]) {
    assert.equal(isOwnerLifecycleRequest({ headers: { authorization } }, token), false, authorization);
  }
});

test('rejects malformed request objects and non-string authorization headers', () => {
  assert.equal(isOwnerLifecycleRequest(null, 'owner-secret-token'), false);
  assert.equal(isOwnerLifecycleRequest({}, 'owner-secret-token'), false);
  assert.equal(isOwnerLifecycleRequest({ headers: { authorization: ['Bearer owner-secret-token'] } }, 'owner-secret-token'), false);
});
