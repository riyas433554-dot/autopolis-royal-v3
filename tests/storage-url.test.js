import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSupabaseStorageUrl } from '../api/storage-url.js';

const base='https://project.supabase.co';

test('normalizes Supabase Storage relative and absolute signed URLs',()=>{
  assert.equal(normalizeSupabaseStorageUrl('/object/upload/sign/bucket/path?token=abc',base),
    base+'/storage/v1/object/upload/sign/bucket/path?token=abc');
  assert.equal(normalizeSupabaseStorageUrl('/storage/v1/object/sign/bucket/path?token=abc',base),
    base+'/storage/v1/object/sign/bucket/path?token=abc');
  assert.equal(normalizeSupabaseStorageUrl(base+'/storage/v1/object/sign/bucket/path?token=abc',base),
    base+'/storage/v1/object/sign/bucket/path?token=abc');
  assert.equal(normalizeSupabaseStorageUrl(base+'/object/upload/sign/bucket/path?token=abc',base),
    base+'/storage/v1/object/upload/sign/bucket/path?token=abc');
});

test('rejects non-HTTPS and foreign signed URLs',()=>{
  assert.throws(()=>normalizeSupabaseStorageUrl('http://project.supabase.co/storage/v1/object/sign/x',base),/outside the configured/);
  assert.throws(()=>normalizeSupabaseStorageUrl('https://evil.example/storage/v1/object/sign/x',base),/outside the configured/);
  assert.throws(()=>normalizeSupabaseStorageUrl('/other/path',base),/outside the configured/);
});
