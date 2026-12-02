import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyPreviewUrl } from '../api/preview-url-verifier.js';

const response = (status, type) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: { get: name => name.toLowerCase() === 'content-type' ? type : null },
});

test('accepts a reachable audio preview on an allowlisted host with matching MIME', async () => {
  const url = await verifyPreviewUrl('https://media.example/audio.mp3', 'audio', {
    AUTOPOLIS_PREVIEW_HOSTS: 'media.example',
  }, async (_url, options) => {
    assert.equal(options.method, 'HEAD');
    assert.equal(options.redirect, 'manual');
    return response(200, 'audio/mpeg');
  });
  assert.equal(url, 'https://media.example/audio.mp3');
});

test('rejects preview hosts that are not explicitly allowlisted', async () => {
  await assert.rejects(
    verifyPreviewUrl('https://untrusted.example/game', 'playable', {
      AUTOPOLIS_PREVIEW_HOSTS: 'media.example',
    }, async () => { throw new Error('fetch must not run for an untrusted host'); }),
    /not on the preview host allowlist/,
  );
});

test('rejects non-2xx responses and mismatched content types', async () => {
  await assert.rejects(
    verifyPreviewUrl('https://media.example/audio.mp3', 'audio', { AUTOPOLIS_PREVIEW_HOSTS: 'media.example' }, async () => response(404, 'audio/mpeg')),
    /Preview URL returned HTTP 404/,
  );
  await assert.rejects(
    verifyPreviewUrl('https://media.example/audio.mp3', 'audio', { AUTOPOLIS_PREVIEW_HOSTS: 'media.example' }, async () => response(200, 'text/html')),
    /content type does not match/,
  );
});

test('rejects redirects and unsafe URL schemes', async () => {
  await assert.rejects(
    verifyPreviewUrl('https://media.example/game', 'playable', { AUTOPOLIS_PREVIEW_HOSTS: 'media.example' }, async () => response(302, 'text/html')),
    /redirects are not accepted/,
  );
  await assert.rejects(
    verifyPreviewUrl('http://media.example/game', 'playable', { AUTOPOLIS_PREVIEW_HOSTS: 'media.example' }, async () => response(200, 'text/html')),
    /public credential-free HTTPS/,
  );
});
