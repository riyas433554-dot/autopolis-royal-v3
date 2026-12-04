import test from 'node:test';
import assert from 'node:assert/strict';
import { isExplicitlyIncomplete } from '../agent-completion.js';

test('explicit partial, incomplete and blocked statuses are not accepted as complete', () => {
  assert.equal(isExplicitlyIncomplete('Completion status: PARTIAL\nSome work remains.'), true);
  assert.equal(isExplicitlyIncomplete('**Status:** Incomplete\nAcceptance criteria unmet.'), true);
  assert.equal(isExplicitlyIncomplete('Completion status: BLOCKED'), true);
});

test('explicit inability to finish is detected', () => {
  assert.equal(isExplicitlyIncomplete('I was unable to complete the assigned task.'), true);
  assert.equal(isExplicitlyIncomplete('The required tests were not created.'), true);
});

test('normal limitations do not automatically make a deliverable incomplete', () => {
  assert.equal(isExplicitlyIncomplete('The audit is complete. No device test was run because this was a documentation task.'), false);
  assert.equal(isExplicitlyIncomplete('No repository changes are claimed; this is a verified design report.'), false);
  assert.equal(isExplicitlyIncomplete(''), false);
});


test('non-COMPLETE completion status values are incomplete', () => {
  assert.equal(isExplicitlyIncomplete('Completion status: Deliverable created, tests not executed.'), true);
  assert.equal(isExplicitlyIncomplete('Completion status: COMPLETE'), false);
});

test('markdown bold status labels are parsed safely', () => {
  assert.equal(isExplicitlyIncomplete('**Status:** Incomplete'), true);
  assert.equal(isExplicitlyIncomplete('**Completion status:** COMPLETE'), false);
});


test('markdown heading prefixes do not hide non-COMPLETE status', () => {
  assert.equal(isExplicitlyIncomplete('## Completion status: PARTIAL'), true);
  assert.equal(isExplicitlyIncomplete('### Status: BLOCKED'), true);
  assert.equal(isExplicitlyIncomplete('## Completion status: COMPLETE'), false);
});
