import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPANY_PRODUCTION_PRESETS,
  getCompanyProductionPreset,
  buildCompanyProductionTaskForm,
} from '../shared/company-production-presets.js';

test('production presets cover video formats, 2D/3D games, VFX/CGI/edit/SFX and construction', () => {
  const ids = COMPANY_PRODUCTION_PRESETS.map(item => item.id);
  assert.equal(COMPANY_PRODUCTION_PRESETS.length, 14);
  assert.equal(getCompanyProductionPreset('social-ad').deliverable_type, 'video');
  for (const id of [
    'video-short-vertical', 'video-long-form', 'video-documentary', 'video-cinematic', 'video-anime',
    'video-cartoon-2d', 'video-agent-vlog', 'video-educational-2d', 'video-educational-3d',
    'game-2d', 'game-3d', 'vfx-cgi-edit-sfx', 'vyom-construction', 'social-ad',
  ]) assert.ok(ids.includes(id), 'missing preset ' + id);
});

test('selecting a preset builds a company-scoped task with its building and deliverable type', () => {
  const companies = [
    { id: 12, name: 'Game Studio A', building_slug: 'game-studio-a' },
    { id: 17, name: 'Game Studio B', building_slug: 'game-studio-b' },
  ];
  const form = buildCompanyProductionTaskForm('game-3d', companies);
  assert.equal(form.company_id, '17');
  assert.equal(form.building_slug, 'game-studio-b');
  assert.equal(form.deliverable_type, 'game');
  assert.match(form.description, /Blender/i);
  assert.match(form.description, /Godot/i);
  assert.equal(form.agent_name, '');
});

test('unknown workflow preset returns no task form instead of guessing a company', () => {
  assert.equal(getCompanyProductionPreset('made-up-workflow'), null);
  assert.equal(buildCompanyProductionTaskForm('made-up-workflow', []), null);
});
