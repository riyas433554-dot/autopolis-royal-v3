import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('agent output is declared outside the handler try block for catch recovery', () => {
  const source = readFileSync(new URL('../api/agent-run.js', import.meta.url), 'utf8');
  const claimState = source.indexOf('let claimedTask = null;');
  const handlerTry = source.indexOf('\n  try {', claimState);
  const outputDeclaration = source.indexOf('let output =', claimState);

  assert.ok(claimState >= 0, 'claim state declaration must exist');
  assert.ok(handlerTry > claimState, 'handler try block must exist');
  assert.ok(outputDeclaration > claimState && outputDeclaration < handlerTry,
    'output must be declared before the try so catch can preserve partial output');
  assert.equal(source.indexOf('let output =', handlerTry), -1,
    'output must not be redeclared inside the try block');
});
