import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getCompanyProductionWorkflow,
  buildCompanyProductionWorkflowPrompt,
  shouldDispatchVideoRenderer,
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
  assert.match(buildCompanyProductionWorkflowPrompt({ company_id: 17, title: '3D game', description: 'Playable 3D project', deliverable_type: 'game' }), /res:\/\/assets\/generated-assets\\.glb/);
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
