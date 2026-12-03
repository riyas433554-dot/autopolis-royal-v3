export const REFERENCE_CATEGORIES = Object.freeze({
  'film-cinema': { label: 'Film & Cinema', keywords: ['film', 'movie', 'shot', 'cinematography', 'storyboard', 'screenplay'] },
  'game-development': { label: 'Game Development', keywords: ['game', 'godot', 'unity', 'unreal', 'gameplay', 'level design'] },
  'ai-ml': { label: 'AI & Machine Learning', keywords: ['ai', 'llm', 'model', 'training', 'inference', 'dataset'] },
  'assistant-agents': { label: 'Assistants & Agents', keywords: ['assistant', 'agent', 'tool use', 'orchestration', 'memory', 'workflow'] },
  'vfx-cgi': { label: 'VFX & CGI', keywords: ['vfx', 'cgi', 'compositing', 'simulation', 'particles', 'render'] },
  '3d-blender': { label: '3D & Blender', keywords: ['blender', '3d', 'modeling', 'rigging', 'geometry nodes', 'texture'] },
  'audio-sfx-voice': { label: 'Audio, SFX & Voice', keywords: ['audio', 'sfx', 'sound design', 'voice', 'foley', 'mixing'] },
  'learning-research': { label: 'Learning & Research', keywords: ['learning', 'tutorial', 'course', 'paper', 'research', 'benchmark'] },
  'software-engineering': { label: 'Software Engineering', keywords: ['code', 'api', 'frontend', 'backend', 'testing', 'architecture'] },
  'systems-devops': { label: 'Systems & DevOps', keywords: ['system', 'deployment', 'devops', 'database', 'cloud', 'security'] },
  'design-ui-ux': { label: 'Design & UI/UX', keywords: ['design', 'ui', 'ux', 'figma', 'brand', 'accessibility'] },
  animation: { label: 'Animation & Motion', keywords: ['animation', 'motion', 'character', '2d', '3d', 'storyboard'] },
  'writing-story': { label: 'Writing & Story', keywords: ['writing', 'story', 'script', 'dialogue', 'narrative', 'worldbuilding'] },
  'business-company': { label: 'Business & Company Operations', keywords: ['business', 'company', 'client', 'sales', 'operations', 'strategy'] },
  security: { label: 'Security & Privacy', keywords: ['security', 'privacy', 'threat model', 'audit', 'compliance'] },
  'data-analytics': { label: 'Data & Analytics', keywords: ['data', 'analytics', 'sql', 'metrics', 'visualization', 'statistics'] },
  general: { label: 'General Reference', keywords: ['reference', 'documentation', 'resource', 'guide'] },
});

export const REFERENCE_TYPES = Object.freeze([
  'website', 'documentation', 'tutorial', 'course', 'research-paper',
  'benchmark', 'dataset', 'model', 'prompt', 'workflow', 'template',
  'source-code', 'project-file', 'image', 'video', 'audio', '3d-asset',
  'texture', 'font', 'plugin', 'api', 'other',
]);

export function normalizeReferenceCategory(value) {
  const key = String(value || '').trim().toLowerCase();
  return Object.hasOwn(REFERENCE_CATEGORIES, key) ? key : 'general';
}

export function normalizeReferenceTags(value) {
  const values = Array.isArray(value) ? value : String(value || '').split(',');
  const seen = new Set();
  const result = [];
  for (const raw of values) {
    const tag = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 48);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
    if (result.length >= 40) break;
  }
  return result;
}

export function buildReferenceSearchFilter(value) {
  const rawTerms = String(value || '').toLowerCase().match(/[a-z0-9]+/g) || [];
  const terms = [...new Set(rawTerms)].slice(0, 8);
  if (!terms.length) return '';
  const clauses = terms.map(term =>
    'or(title.ilike.%' + term + '%,subcategory.ilike.%' + term +
    '%,description.ilike.%' + term + '%,tags.ilike.%' + term + '%)',
  );
  return clauses.length === 1 ? clauses[0] : 'and(' + clauses.join(',') + ')';
}
