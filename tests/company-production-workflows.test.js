import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getCompanyProductionWorkflow,
  buildCompanyProductionWorkflowPrompt,
  shouldDispatchVideoRenderer,
  validateRequiredMediaEvidence,
} from '../api/company-production-workflows.js';

test('game studios get an executable 2D/3D Godot production and release workflow', () => {
  const workflow = getCompanyProductionWorkflow({
    company_id: 12,
    title: 'Build a 2D platformer demo',
    description: 'Create a playable 2D game to publish or sell.',
    deliverable_type: 'game',
  });
  assert.equal(workflow.business, 'Game Studio');
  assert.equal(workflow.profile, '2d-game');
  assert.deepEqual(workflow.requiredActions, ['game_2d_pipeline']);
  assert.ok(workflow.releaseChecklist.some(item => /license|rights/i.test(item)));
  assert.ok(workflow.releaseChecklist.some(item => /build|export/i.test(item)));
});

test('3D game task uses a connected Blender-to-Godot build pipeline', () => {
  const workflow = getCompanyProductionWorkflow({
    company_id: 17,
    title: 'Create a 3D game prototype',
    description: '3D third-person exploration game.',
    deliverable_type: 'game',
  });
  assert.equal(workflow.profile, '3d-game');
  assert.deepEqual(workflow.requiredActions, ['game_3d_pipeline']);
  assert.match(buildCompanyProductionWorkflowPrompt({ company_id: 17, title: '3D game', description: 'Playable 3D project', deliverable_type: 'game' }), /res:\/\/assets\/generated-assets\.glb/);
});

test('video company routes requested formats to a production profile and render QC', () => {
  const workflow = getCompanyProductionWorkflow({
    company_id: 6,
    title: 'Make a vertical anime reel',
    description: 'Short 9:16 anime edit with SFX.',
    deliverable_type: 'reel',
  });
  assert.equal(workflow.profile, 'anime-short-vertical');
  assert.equal(workflow.renderPipeline, 'video-renderer');
  assert.ok(!workflow.requiredActions.includes('ffmpeg_probe'));
  assert.ok(workflow.qualityGates.some(item => /aspect|9:16|vertical/i.test(item)));
});

test('VFX/editing company gets a Blender-to-composite-to-QC workflow', () => {
  const workflow = getCompanyProductionWorkflow({
    company_id: 7,
    title: 'CGI shot and edit',
    description: 'Render a CGI shot, composite, add SFX, and deliver the edit.',
    deliverable_type: 'video',
  });
  assert.equal(workflow.business, 'VFX & Editing Studio');
  assert.deepEqual(workflow.requiredActions, ['vfx_pipeline']);
  assert.ok(workflow.qualityGates.some(item => /placeholder SFX|review preview/i.test(item)));
});

test('Vyom Construction gets a planning and evidence workflow, not an unverified build claim', () => {
  const workflow = getCompanyProductionWorkflow({
    company_id: 16,
    title: 'Plan a small construction project',
    description: 'Scope, quantities, schedule and safety review.',
    deliverable_type: 'proposal',
  });
  assert.equal(workflow.business, 'Vyom Construction');
  assert.ok(workflow.deliverables.some(item => /quantity|bill of materials/i.test(item)));
  assert.ok(workflow.qualityGates.some(item => /licensed|professional engineer/i.test(item)));
});

test('prompt includes task-specific workflow and hard completion evidence rules', () => {
  const prompt = buildCompanyProductionWorkflowPrompt({
    company_id: 12,
    title: '2D game prototype',
    description: 'Create a small 2D game.',
    deliverable_type: 'game',
  });
  assert.match(prompt, /game_2d_pipeline/);
  assert.match(prompt, /terminal success|verified receipt/i);
  assert.match(prompt, /do not claim.*publish|never claim.*publish/i);
});

test('video routing distinguishes agent vlogs, casual videos and 2D/3D educational formats', () => {
  const cases = [
    [{ company_id: 6, title: 'Agent vlog episode', deliverable_type: 'video' }, 'agent-vlog'],
    [{ company_id: 10, title: 'Casual daily lifestyle video', deliverable_type: 'video' }, 'casual-video'],
    [{ company_id: 6, title: '3D educational math lesson', deliverable_type: 'video' }, 'educational-3d'],
    [{ company_id: 6, title: '2D educational math explainer', deliverable_type: 'video' }, 'educational-2d'],
  ];
  for (const [task, expected] of cases) {
    assert.equal(getCompanyProductionWorkflow(task).profile, expected);
  }
});

test('3D game workflow uses one composite pipeline so Blender assets feed the Godot build', () => {
  const workflow = getCompanyProductionWorkflow({
    company_id: 17,
    title: 'Create a 3D game prototype',
    description: 'Build a playable third-person game and export a Linux release candidate.',
    deliverable_type: 'game',
  });
  assert.deepEqual(workflow.requiredActions, ['game_3d_pipeline']);
  assert.ok(workflow.phases.some(item => /same pipeline|generated-assets\.glb/i.test(item)));
});

test('video company stays on video renderer when brief includes SFX', () => {
  const workflow = getCompanyProductionWorkflow({
    company_id: 6,
    title: 'Make a vertical anime reel',
    description: 'Short 9:16 anime edit with SFX.',
    deliverable_type: 'reel',
  });
  assert.equal(workflow.profile, 'anime-short-vertical');
  assert.equal(workflow.renderPipeline, 'video-renderer');
});

test('documentary company gets documentary video profile', () => {
  const workflow = getCompanyProductionWorkflow({
    company_id: 3,
    title: 'Create an archival documentary episode',
    description: 'Documentary video with verified sources.',
    deliverable_type: 'video',
  });
  assert.equal(workflow.business, 'Documentary & Archive Studio');
  assert.equal(workflow.profile, 'documentary');
});

test('VFX company video tasks use the VFX pipeline without duplicate generic video renderer dispatch', () => {
  assert.equal(shouldDispatchVideoRenderer({ company_id: 7, deliverable_type: 'video' }), false);
  assert.equal(shouldDispatchVideoRenderer({ company_id: 6, deliverable_type: 'video' }), true);
  assert.equal(shouldDispatchVideoRenderer({ company_id: 13, deliverable_type: 'video' }), true);
});

test('game studio video deliverables use the video renderer rather than game build workflow', () => {
  const workflow = getCompanyProductionWorkflow({
    company_id: 17,
    title: 'Create a gameplay trailer',
    description: 'Cinematic video trailer for a 3D game.',
    deliverable_type: 'video',
  });
  assert.equal(workflow.renderPipeline, 'video-renderer');
  assert.equal(workflow.profile, 'game-trailer');
  assert.equal(shouldDispatchVideoRenderer({ company_id: 17, deliverable_type: 'video' }), true);
});

test('game production cannot complete without a terminal verified worker receipt and expected artifacts', () => {
  const workflow = getCompanyProductionWorkflow({ company_id: 12, title: '2D game', deliverable_type: 'game' });
  const submission = [{ action: 'game_2d_pipeline', job_id: 'job-2d' }];
  assert.match(validateRequiredMediaEvidence(workflow, [], []), /not dispatched/i);
  assert.match(validateRequiredMediaEvidence(workflow, submission, []), /terminal success/i);
  assert.match(validateRequiredMediaEvidence(workflow, submission, [{
    job_id: 'job-2d', status: 'succeeded',
    receipt: { runner: 'github-actions-ephemeral', action: 'game_2d_pipeline', artifact_count: 1 },
    artifacts: [{ path: 'game-build-receipt.json', size_bytes: 100, sha256: 'a'.repeat(64) }],
  }]), /artifact metadata|expected artifact/i);
});

test('game production accepts matching successful job with runtime, project and launch artifacts', () => {
  const workflow = getCompanyProductionWorkflow({ company_id: 17, title: '3D game', description: 'third-person 3D', deliverable_type: 'game' });
  const submission = [{ action: 'game_3d_pipeline', job_id: 'job-3d' }];
  const artifacts = [
    'autopolis-godot-runtime.tar.xz',
    'autopolis-game-project.tar.gz',
    'run-game.sh',
    'game-build-receipt.json',
  ].map((file, index) => ({ path: file, size_bytes: 100 + index, sha256: 'b'.repeat(64) }));
  assert.equal(validateRequiredMediaEvidence(workflow, submission, [{
    job_id: 'job-3d', status: 'succeeded',
    receipt: { runner: 'github-actions-ephemeral', action: 'game_3d_pipeline', artifact_count: artifacts.length },
    artifacts,
  }]), null);
});

test('VFX production requires its private preview, SFX and QC artifact from the matching job', () => {
  const workflow = getCompanyProductionWorkflow({ company_id: 7, title: 'CGI VFX', deliverable_type: 'video' });
  const submission = [{ action: 'vfx_pipeline', job_id: 'job-vfx' }];
  const artifacts = ['vfx-review.mp4', 'generated-sfx.wav', 'vfx-qc.json']
    .map((file, index) => ({ path: file, size_bytes: 200 + index, sha256: 'c'.repeat(64) }));
  assert.equal(validateRequiredMediaEvidence(workflow, submission, [{
    job_id: 'job-vfx', status: 'succeeded',
    receipt: { runner: 'github-actions-ephemeral', action: 'vfx_pipeline', artifact_count: artifacts.length },
    artifacts,
  }]), null);
  assert.match(validateRequiredMediaEvidence(workflow, submission, [{
    job_id: 'job-vfx', status: 'succeeded',
    receipt: { runner: 'github-actions-ephemeral', action: 'vfx_pipeline', artifact_count: artifacts.length },
    artifacts: artifacts.slice(0, 2),
  }]), /artifact metadata|expected artifact/i);
});

test('VFX service portfolio design tasks do not require rendering a video', () => {
  const workflow = getCompanyProductionWorkflow({
    company_id: 7,
    title: 'VFX & Editing Studio service portfolio',
    description: 'Create VFX/CGI/editing service catalog, sample demo briefs, production pipeline, revision policy, portfolio page copy and client handoff checklist.',
    deliverable_type: 'design',
  });
  assert.deepEqual(workflow.requiredActions, []);
  assert.equal(workflow.renderPipeline, null);
  assert.ok(workflow.phases.some(phase => /service catalog|portfolio/i.test(phase)));
});

test('Game studio proposal tasks do not require building a game binary', () => {
  const workflow = getCompanyProductionWorkflow({
    company_id: 17,
    title: 'Game Studio business proposal',
    description: 'Prepare company services, production process, pricing assumptions and client handoff.',
    deliverable_type: 'proposal',
  });
  assert.deepEqual(workflow.requiredActions, []);
  assert.equal(workflow.renderPipeline, null);
  assert.ok(workflow.phases.some(phase => /proposal|planning/i.test(phase)));
});

test('actual game deliverables retain the composite build gate', () => {
  assert.deepEqual(getCompanyProductionWorkflow({
    company_id: 17, title: '2D game prototype', deliverable_type: 'game',
  }).requiredActions, ['game_2d_pipeline']);
  assert.deepEqual(getCompanyProductionWorkflow({
    company_id: 17, title: '3D game prototype', description: 'third-person 3D', deliverable_type: 'game',
  }).requiredActions, ['game_3d_pipeline']);
});
