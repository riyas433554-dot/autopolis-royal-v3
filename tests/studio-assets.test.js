import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const existingStudioBuildings = new Set([
  'operations-tower', 'media-studio', 'creator-hub', 'vfx-editing-co',
  'animation-anime', 'animation-cartoon', 'animation-movie',
  'innovation-garage', 'game-studio-b', 'game-center', 'social-nexus',
]);

test('four studio blueprints define roles, I/O, tool tiers, acceptance and scoring', () => {
  const studioKeys = ['realism', 'animation', 'vfx', 'game_publisher'];
  const allRoleKeys = new Set();
  let roleCount = 0;
  for (const studioKey of studioKeys) {
    const blueprint = readJson(`data/studio-blueprints/${studioKey}.json`);
    assert.equal(blueprint.studio_key, studioKey);
    assert.ok(blueprint.roles.length >= 5);
    for (const role of blueprint.roles) {
      assert.ok(role.role_key && role.building_slug);
      assert.ok(existingStudioBuildings.has(role.building_slug), role.building_slug);
      assert.ok([1, 2, 3].includes(role.tool_tier));
      assert.ok(role.inputs.length && role.outputs.length && role.acceptance_criteria.length);
      assert.ok(Object.values(role.score_weights).every((weight) => Number.isFinite(weight) && weight >= 0));
      assert.equal(Object.values(role.score_weights).reduce((sum, weight) => sum + weight, 0), 100);
      const compositeKey = `${studioKey}:${role.role_key}`;
      assert.ok(!allRoleKeys.has(compositeKey), `duplicate studio role ${compositeKey}`);
      allRoleKeys.add(compositeKey);
      roleCount += 1;
    }
  }
  const mapping = readJson('data/studio-role-building-map.json');
  assert.equal(mapping.roles.length, roleCount);
  for (const entry of mapping.roles) {
    assert.ok(allRoleKeys.has(`${entry.studio_key}:${entry.role_key}`));
    assert.ok(existingStudioBuildings.has(entry.building_slug));
    assert.equal(entry.existing_building, true);
  }
});

test('Recipe Card schema requires provenance, metadata, analysis and abstract recipe', () => {
  const schema = readJson('schemas/recipe-card.schema.json');
  assert.equal(schema.schema_version, undefined);
  assert.ok(schema.required.includes('source'));
  assert.ok(schema.required.includes('rights'));
  assert.ok(schema.required.includes('media_metadata'));
  assert.ok(schema.required.includes('analysis'));
  assert.ok(schema.required.includes('abstract_recipe'));
  assert.ok(schema.properties.rights.properties.owner_verified.default === false);
  assert.ok(schema.properties.abstract_recipe.properties.creative_notes.description.includes('do not reproduce'));
});

test('compliance controls include consent, disclosure, asset provenance and identity restrictions', () => {
  const policy = readJson('data/studio-compliance-controls.json');
  assert.match(policy.notice, /Not legal advice/i);
  const ids = new Set(policy.controls.map((control) => control.id));
  for (const required of [
    'DPDP-AGE-CONSENT', 'GDPR-DATA-MINIMIZATION', 'FONTS-SELF-HOST',
    'CIPA-REPLAY-CHAT', 'CAN-SPAM-UNSUBSCRIBE', 'AI-DISCLOSURE',
    'ASSET-LICENSE-METADATA', 'NO-LIKENESS-DEEPFAKE',
    'NO-COPYRIGHTED-CHARACTERS', 'HUMAN-RELEASE-GATE',
  ]) assert.ok(ids.has(required), required);
});

test('registry seed remains proposal-only, inert, RLS-protected and unverified', () => {
  const sql = readFileSync('supabase/proposals/studio_tool_registry_proposal_seed.sql', 'utf8');
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /revoke all .* from anon, authenticated/i);
  assert.match(sql, /owner_verified,pinned_ref,license_checked_at,enabled/i);
  assert.match(sql, /false,'TBD',null,false/i);
  assert.match(sql, /PROPOSAL ONLY/i);
  assert.match(sql, /grant usage, select on sequence/i);
  assert.doesNotMatch(sql, /alter table public\.buildings/i);
});

test('Academy checks distinguish CI-verified controls from unrun media proofs', () => {
  const academy = readJson('data/studio-academy-checks.json');
  const checks = new Map(academy.checks.map((check) => [check.id, check]));
  for (const id of ['studio-blueprint-shape', 'role-building-map', 'registry-inert-seed', 'recipe-card-contract', 'command-safety']) {
    assert.equal(checks.get(id).execution_status, 'ci_verified');
  }
  assert.equal(checks.get('gdtoolkit-tier1-fixture').execution_status, 'not_run');
  assert.equal(checks.get('recipe-extractor-tier2-13refs').execution_status, 'blocked_reference_set');
  assert.equal(checks.get('academy-reference-scoring').execution_status, 'blocked_reference_set');
  assert.equal(checks.get('rights-and-disclosure').execution_status, 'policy_defined_not_runtime_enforced');
});
