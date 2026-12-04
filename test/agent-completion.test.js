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

test('Android source artifacts in the actual repository paths satisfy the code gate', () => {
  const task = { deliverable_type: 'code', team_id: '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9' };
  assert.equal(hasCodeDeliverableEvidence({
    task,
    output: 'Added the Android source patch and regression tests.',
    fileManifest: [{ path: 'app/src/main/java/com/hermes/assistant/MainActivity.kt', size_bytes: 1200 }],
  }), true);
  assert.equal(hasCodeDeliverableEvidence({
    task,
    output: 'Created a complete unified diff.',
    fileManifest: [{ path: 'patches/android/task-133.patch', size_bytes: 1500 }],
  }), true);
});

test('Autopolis source artifacts in the actual repository paths satisfy the code gate', () => {
  const task = { deliverable_type: 'code', team_id: 'f22f48dd-2085-4260-9b0e-cdedc11ef20b' };
  assert.equal(hasCodeDeliverableEvidence({
    task,
    output: 'Added source and regression tests.',
    fileManifest: [{ path: 'api/task-runner.js', size_bytes: 900 }],
  }), true);
  assert.equal(hasCodeDeliverableEvidence({
    task,
    output: 'Created a complete patch.',
    fileManifest: [{ path: 'patches/vyom-factory/task-144.diff', size_bytes: 1200 }],
  }), true);
});

test('report tasks do not require code artifacts', () => {
  assert.equal(hasCodeDeliverableEvidence({
    task: { deliverable_type: 'report', team_id: '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9' },
    output: 'Verified report.',
    fileManifest: [{ path: 'review.md', size_bytes: 300 }],
  }), true);
});

test('repository commit evidence is accepted only with a SHA and test evidence', () => {
  const task = { deliverable_type: 'code', team_id: '14f3c3a4-2862-4985-a43b-f0c9be8ac8c9' };
  assert.equal(hasCodeDeliverableEvidence({
    task,
    output: 'Committed 1234567. Tests passed in CI.',
    fileManifest: [],
  }), true);
  assert.equal(hasCodeDeliverableEvidence({
    task,
    output: 'Committed the changes. Tests passed.',
    fileManifest: [],
  }), false);
});
