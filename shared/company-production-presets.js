export const COMPANY_PRODUCTION_PRESETS = Object.freeze([
  {
    id: 'video-short-vertical', label: 'Video · Shorts / Reels (9:16)', company_id: 6, deliverable_type: 'reel',
    title: 'Produce a vertical short / reel',
    description: 'Create a 9:16 short video. Deliver a concise concept, script/beat sheet, storyboard, original or rights-cleared visuals, captions, thumbnail, rendered MP4, and terminal render/QC receipt. Keep the draft private; distinguish queued render from completed render.',
  },
  {
    id: 'video-long-form', label: 'Video · Long-form / YouTube', company_id: 10, deliverable_type: 'video',
    title: 'Produce a long-form YouTube video',
    description: 'Create a long-form video with outline, complete script, scene/shot plan, narration coverage, captions, thumbnail and source/rights notes. Render through the configured pipeline; verify actual MP4 metadata and QC receipt before calling the video complete.',
  },
  {
    id: 'video-documentary', label: 'Video · Documentary / Archive', company_id: 3, deliverable_type: 'video',
    title: 'Produce a documentary or archive episode',
    description: 'Create a documentary episode with research outline, source-checked script, archival/source rights log, interview/voiceover plan, shot list, captions, thumbnail and rendered review video. Keep factual claims tied to cited sources and label licensed/public-domain archive assets. Verify actual render metadata and QC before calling it complete.',
  },
  {
    id: 'video-cinematic', label: 'Video · Cinematic / Movie scene', company_id: 4, deliverable_type: 'movie',
    title: 'Produce a cinematic movie-style scene',
    description: 'Create a cinematic scene package: treatment, screenplay/shot list, camera and lighting plan, original or licensed assets, narration/dialogue plan and rendered scene. Label template-based fallback honestly; require a terminal render/QC receipt and real artifact metadata.',
  },
  {
    id: 'video-anime', label: 'Video · Anime episode / scene', company_id: 14, deliverable_type: 'anime',
    title: 'Produce an anime scene or episode',
    description: 'Create an anime production package: scene script, storyboard, character/continuity notes, shot list, original or licensed assets, dialogue/narration, SFX plan, captions and rendered output. Verify terminal render/QC evidence; keep output private during implementation.',
  },
  {
    id: 'video-cartoon-2d', label: 'Video · 2D cartoon / motion graphics', company_id: 5, deliverable_type: 'video',
    title: 'Produce a 2D cartoon / motion graphics video',
    description: 'Create a 2D animation/explainer with storyboard, scene timing, vector/2D asset plan, transitions, captions, narration/SFX and rendered output. Verify duration, aspect ratio, audio and QC receipt.',
  },
  {
    id: 'video-agent-vlog', label: 'Video · Agent vlog', company_id: 10, deliverable_type: 'video',
    title: 'Produce an agent vlog episode',
    description: 'Create an agent-vlog episode with host/avatar concept, natural script, scene beats, visual plan, narration, captions, thumbnail and rendered output. Do not claim avatar animation or render completed without the actual artifact and QC receipt.',
  },
  {
    id: 'video-educational-2d', label: 'Video · 2D educational / math', company_id: 6, deliverable_type: 'video',
    title: 'Produce a 2D educational / math video',
    description: 'Create a 2D educational video with learning objective, fact-checked explanation, worked examples, visual storyboard, captions, narration and rendered output. Check math/content accuracy and final video metadata/QC.',
  },
  {
    id: 'video-educational-3d', label: 'Video · 3D educational / math', company_id: 10, deliverable_type: 'video',
    title: 'Produce a 3D educational / math video',
    description: 'Create a 3D educational video with learning objective, fact-checked explanation, 3D scene/camera plan, Blender assets when available, narration, captions and rendered output. Verify actual render artifact and QC; do not call a still image a 3D animation.',
  },
  {
    id: 'game-2d', label: 'Game · 2D playable game', company_id: 12, deliverable_type: 'game',
    title: 'Build a playable 2D game release candidate',
    description: 'Build a complete 2D Godot game in game/: project.godot, launch scene, core loop, controls, restart/exit, README and asset credits. Submit game_2d_pipeline with project_path=game for one-job import, headless test, PCK validation and runnable Linux preview bundle with the Godot 4.4.1 runtime plus project source. Deliver tested source, preview bundle, screenshots and release checklist; standalone store export is a separate release step. No publish/sale claim without platform evidence.',
  },
  {
    id: 'game-3d', label: 'Game · 3D playable game', company_id: 17, deliverable_type: 'game',
    title: 'Build a playable 3D game release candidate',
    description: 'Build a 3D Godot game in game/ plus a Blender scene at game/blender/scene.blend or game/blender/create_assets.py (assets/ equivalents accepted). Submit game_3d_pipeline with project_path=game: Blender exports generated-assets.glb into game/assets/; reference res://assets/generated-assets.glb from the Godot main scene. The same job imports, headless-tests, validates a PCK and packages a runnable Linux preview bundle with Godot runtime plus project source. Deliver tested source, GLB and preview bundle; standalone store export is a separate release step. No publish/sale claim without platform evidence.',
  },
  {
    id: 'vfx-cgi-edit-sfx', label: 'Studio · VFX / CGI / Editing / SFX', company_id: 7, deliverable_type: 'video',
    title: 'Produce a VFX / CGI edit with SFX',
    description: 'Create a Blender scene at vfx/blender/create_scene.py or vfx/blender/scene.blend (assets/ equivalents accepted). Submit vfx_pipeline with project_path=vfx. It renders a 72-frame Blender scene, assembles a 3-second 1280x720 review cut, muxes task-selected procedural placeholder SFX and verifies H.264/AAC streams with ffprobe. Deliver the scene source, review cut, placeholder WAV and QC receipt; do not label the 3-second preview or tone as final commercial video/SFX.',
  },
  {
    id: 'vyom-construction', label: 'Vyom Construction · Project plan', company_id: 16, deliverable_type: 'proposal',
    title: 'Prepare a Vyom Construction project package',
    description: 'Prepare scope, site assumptions and missing data, phased schedule, quantity/Bill of Materials with units and calculation basis, cost estimate with price source/date, concept drawing or non-structural model if requested, risk/safety checklist, inspection points and change log. Flag permits and structural/safety decisions for licensed local professionals. Do not claim engineering certification or physical construction.',
  },
  {
    id: 'social-ad', label: 'Business · Social ad campaign', company_id: 13, deliverable_type: 'video',
    title: 'Produce a social ad campaign draft',
    description: 'Create campaign objective, audience/placement, CTA, copy variants, storyboard, original or rights-cleared creative, platform-specific format, captions, factual-claim/brand/rights checks and a private handoff package. Publishing is separate and requires connected account and configured quality/safety checks.',
  },
]);

export function getCompanyProductionPreset(presetId) {
  return COMPANY_PRODUCTION_PRESETS.find(item => item.id === String(presetId)) || null;
}

export function buildCompanyProductionTaskForm(presetId, companies = []) {
  const preset = getCompanyProductionPreset(presetId);
  if (!preset) return null;
  const company = Array.isArray(companies) ? companies.find(item => Number(item.id) === preset.company_id) : null;
  return {
    title: preset.title,
    description: preset.description,
    building_slug: String(company?.building_slug || 'operations-tower'),
    agent_name: '',
    priority: 'medium',
    company_id: String(preset.company_id),
    deliverable_type: preset.deliverable_type,
    video_resolution: 'source',
  };
}
