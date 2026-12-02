import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareGamePreviewHtml } from '../api/game-preview.js';

test('accepts a self-contained playable canvas preview and injects a restrictive CSP', () => {
  const html = '<!doctype html><html><head><title>Mini Game</title></head><body><canvas id="game"></canvas><script>const c=document.querySelector("canvas");</script></body></html>';
  const prepared = prepareGamePreviewHtml(html);
  assert.match(prepared, /<canvas/i);
  assert.match(prepared, /Content-Security-Policy/i);
  assert.match(prepared, /connect-src 'none'/);
});

test('rejects report-only HTML without a playable visual surface', () => {
  assert.throws(() => prepareGamePreviewHtml('<html><body><h1>Game report</h1></body></html>'), /canvas, SVG or interactive game surface/);
});

test('rejects external scripts and embedded iframes', () => {
  assert.throws(() => prepareGamePreviewHtml('<html><body><canvas></canvas><script src="https://evil.example/game.js"></script></body></html>'), /external scripts/);
  assert.throws(() => prepareGamePreviewHtml('<html><body><canvas></canvas><iframe src="https://evil.example"></iframe></body></html>'), /iframes/);
});

test('rejects oversized preview HTML', () => {
  assert.throws(() => prepareGamePreviewHtml('<html><body><canvas></canvas>' + 'x'.repeat(220000) + '</body></html>'), /200 KB/);
});
