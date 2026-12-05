import test from 'node:test';
import assert from 'node:assert/strict';
import { hasCodeDeliverableEvidence, isExplicitlyIncomplete } from '../agent-completion.js';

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


test('unfinished action statements are rejected instead of marked complete', () => {
  assert.equal(isExplicitlyIncomplete('Let me inspect the source files and create a patch.'), true);
  assert.equal(isExplicitlyIncomplete('I will now run the tests and implement the fix.'), true);
  assert.equal(isExplicitlyIncomplete('I will add the patch after this response.'), true);
});

test('company code tasks require an actual repository source file or patch artifact', () => {
  const task = { deliverable_type: 'code', team_id: '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9' };
  assert.equal(hasCodeDeliverableEvidence({ task, output: 'I inspected the files.', fileManifest: [] }), false);
  assert.equal(hasCodeDeliverableEvidence({
    task,
    output: 'Completed a detailed plan and review.',
    fileManifest: [{ path: 'plans/android-repair.md', size_bytes: 4000 }],
  }), false);
  assert.equal(hasCodeDeliverableEvidence({
    task,
    output: 'Created the implementation.',
    fileManifest: [{ path: 'work/android/MainActivity.kt', size_bytes: 4000 }],
  }), false);
});

test('Android code tasks require real source and test artifacts', () => {
  const task = { deliverable_type: 'code', team_id: '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9' };
  assert.equal(hasCodeDeliverableEvidence({
    task,
    output: 'Added source.',
    fileManifest: [{ path: 'app/src/main/java/com/hermes/assistant/MainActivity.kt', size_bytes: 1200, content: 'class MainActivity { fun send() {} }' }],
  }), false);
  assert.equal(hasCodeDeliverableEvidence({
    task,
    output: 'Added source and tests.',
    fileManifest: [
      { path: 'app/src/main/java/com/hermes/assistant/MainActivity.kt', size_bytes: 1200, content: 'class MainActivity { fun send() {} }' },
      { path: 'app/src/test/java/com/hermes/assistant/MessageQueueTest.kt', size_bytes: 700, content: '@Test fun rapidSendsAreQueued() { assertEquals(3, queue.size) }' },
    ],
  }), true);
});

test('Android unified patches must contain both source and regression-test changes', () => {
  const task = { deliverable_type: 'code', team_id: '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9' };
  const patchPath = 'patches/android/task-133.patch';
  assert.equal(hasCodeDeliverableEvidence({
    task, output: 'Patch created.',
    fileManifest: [{ path: patchPath, size_bytes: 1500, content: [
      '--- a/app/src/main/MainActivity.kt', '+++ b/app/src/main/MainActivity.kt', '+class MainActivity',
    ].join('\\n') }],
  }), false);
  assert.equal(hasCodeDeliverableEvidence({
    task, output: 'Patch includes only a test.',
    fileManifest: [{ path: patchPath, size_bytes: 1500, content: [
      '--- a/app/src/test/java/QueueTest.kt', '+++ b/app/src/test/java/QueueTest.kt', '+@Test fun rapidSendsAreQueued() { assertTrue(true) }',
    ].join('\\n') }],
  }), false);
  assert.equal(hasCodeDeliverableEvidence({
    task, output: 'Patch includes implementation and regression test.',
    fileManifest: [{ path: patchPath, size_bytes: 1900, content: [
      '--- a/app/src/main/MainActivity.kt', '+++ b/app/src/main/MainActivity.kt', '+class MainActivity { fun send() {} }',
      '--- a/app/src/test/java/QueueTest.kt', '+++ b/app/src/test/java/QueueTest.kt', '+@Test fun rapidSendsAreQueued() { assertTrue(true) }',
    ].join('\\n') }],
  }), true);
});

test('Autopolis code tasks require real source and test artifacts', () => {
  const task = { deliverable_type: 'code', team_id: 'f22f48dd-2085-4265-9b0e-cdedc11ef20b' };
  assert.equal(hasCodeDeliverableEvidence({
    task,
    output: 'Added source.',
    fileManifest: [{ path: 'api/task-runner.js', size_bytes: 900, content: 'export function run() {}' }],
  }), false);
  assert.equal(hasCodeDeliverableEvidence({
    task,
    output: 'Added source and tests.',
    fileManifest: [
      { path: 'api/task-runner.js', size_bytes: 900, content: 'export function run() {}' },
      { path: 'test/task-runner.test.js', size_bytes: 500, content: "test('retries', () => { assert.ok(true); });" },
    ],
  }), true);
});

test('Autopolis unified patches must contain both source and regression-test changes', () => {
  const task = { deliverable_type: 'code', team_id: 'f22f48dd-2085-4265-9b0e-cdedc11ef20b' };
  const patchPath = 'patches/vyom-factory/task-144.diff';
  assert.equal(hasCodeDeliverableEvidence({
    task, output: 'Patch created.',
    fileManifest: [{ path: patchPath, size_bytes: 1200, content: [
      '--- a/task-runner.js', '+++ b/task-runner.js', '+return true;',
    ].join('\\n') }],
  }), false);
  assert.equal(hasCodeDeliverableEvidence({
    task, output: 'Patch includes implementation and regression test.',
    fileManifest: [{ path: patchPath, size_bytes: 1600, content: [
      '--- a/task-runner.js', '+++ b/task-runner.js', '+return true;',
      '--- a/test/task-runner.test.js', '+++ b/test/task-runner.test.js', "+test('retry', () => assert.ok(true));",
    ].join('\\n') }],
  }), true);
});

test('report tasks do not require code artifacts', () => {
  assert.equal(hasCodeDeliverableEvidence({
    task: { deliverable_type: 'report', team_id: '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9' },
    output: 'Verified report.',
    fileManifest: [{ path: 'review.md', size_bytes: 300 }],
  }), true);
});

