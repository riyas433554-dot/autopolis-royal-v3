import test from 'node:test';
import assert from 'node:assert/strict';
import { REFERENCE_CATEGORIES, normalizeReferenceCategory, normalizeReferenceTags, buildReferenceSearchFilter } from '../api/reference-taxonomy.js';

test('provides a shared taxonomy across every Autopolis production and engineering domain', () => {
  for (const category of [
    'film-cinema', 'game-development', 'ai-ml', 'assistant-agents',
    'vfx-cgi', '3d-blender', 'audio-sfx-voice', 'learning-research',
    'software-engineering', 'systems-devops', 'design-ui-ux',
    'animation', 'writing-story', 'business-company', 'security',
    'data-analytics', 'general',
  ]) {
    assert.ok(REFERENCE_CATEGORIES[category], category + ' should be a supported reference category');
  }
});

test('normalizes supported categories and safely falls back for unknown categories', () => {
  assert.equal(normalizeReferenceCategory('3d-blender'), '3d-blender');
  assert.equal(normalizeReferenceCategory('not-a-category'), 'general');
  assert.equal(normalizeReferenceCategory(''), 'general');
});

test('normalizes tags without duplicates or unsafe length growth', () => {
  assert.deepEqual(normalizeReferenceTags('Blender, blender, Geometry Nodes, VFX'), ['Blender', 'Geometry Nodes', 'VFX']);
  assert.ok(normalizeReferenceTags(Array(80).fill('asset').join(',')).length <= 40);
});

test('builds safe AND-across-terms search so multi-word queries are not treated as exact phrases', () => {
  assert.equal(
    buildReferenceSearchFilter('Godot, shader (animation)!'),
    'and(or(title.ilike.%godot%,subcategory.ilike.%godot%,description.ilike.%godot%,tags.ilike.%godot%),or(title.ilike.%shader%,subcategory.ilike.%shader%,description.ilike.%shader%,tags.ilike.%shader%),or(title.ilike.%animation%,subcategory.ilike.%animation%,description.ilike.%animation%,tags.ilike.%animation%))',
  );
});

test('deduplicates and bounds reference search terms', () => {
  const filter = buildReferenceSearchFilter('Blender blender ' + Array(20).fill('render').join(' '));
  assert.equal((filter.match(/title\.ilike/g) || []).length, 2);
});
