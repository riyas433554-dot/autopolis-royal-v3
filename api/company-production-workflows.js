const VIDEO_COMPANIES = new Set([3, 4, 5, 6, 10, 14]);
const GAME_COMPANIES = new Set([12, 17]);

function taskText(task = {}) {
  return [task.title, task.description, task.deliverable_type].map(value => String(value || '')).join(' ').toLowerCase();
}

function has(text, pattern) {
  return pattern.test(text);
}

function videoProfile(text, companyId) {
  if (has(text, /gameplay trailer|game trailer|game teaser/)) return 'game-trailer';
  if (has(text, /anime|manga/)) {
    return has(text, /vertical|9\s*:\s*16|reel|short|shorts/) ? 'anime-short-vertical' : 'anime-episode';
  }
  if (has(text, /agent vlog|agent-vlog|avatar vlog|virtual host/)) return 'agent-vlog';
  if (has(text, /casual|daily|lifestyle|behind[- ]the[- ]scenes/)) return 'casual-video';
  if (has(text, /3d educational|3d math|3d lesson|three[- ]dimensional lesson/)) return 'educational-3d';
  if (has(text, /2d educational|2d math|2d lesson|flat explainer/)) return 'educational-2d';
  if (has(text, /cartoon|2d motion|motion graphics|explainer animation/)) return '2d-motion';
  if (has(text, /vertical|9\s*:\s*16|reel|short|shorts|tiktok/)) return 'short-form-vertical';
  if (has(text, /cinematic|movie|film|trailer/)) return 'cinematic';
  if (has(text, /documentary|archive/)) return 'documentary';
  if (has(text, /educational|math|lesson|tutorial/)) return 'educational';
  if (has(text, /long-form|long form|youtube|episode/)) return 'long-form';
  return companyId === 4 ? 'cinematic' : 'short-form';
}

const WORKFLOWS = {
  video: {
    business: 'Video Production',
    phases: [
      'Confirm format, aspect ratio, duration, audience, language and delivery target.',
      'Create a beat sheet, script, shot list/storyboard and original or rights-cleared asset plan.',
      'Generate/assemble visuals and narration; keep narration aligned to the complete picture duration.',
      'Render through the configured video-render pipeline; do not call a script or storyboard a finished video.',
      'Wait for the render callback and inspect its terminal status, QC report and actual artifact metadata.',
      'Prepare a private review package with captions, thumbnail, source notes and revision list.',
    ],
    renderPipeline: 'video-renderer',
    requiredActions: [],
    qualityGates: [
      'Confirm playable video and audio streams, positive duration, requested aspect ratio and target resolution from artifact metadata.',
      'Check narration coverage, intelligible audio, captions, scene continuity and visible rights/attribution notes.',
      'Label provider limitations and any template-based fallback accurately; never claim cinematic footage from a motion-graphics template.',
    ],
    deliverables: ['Script and storyboard', 'Private rendered video artifact', 'QC receipt and metadata', 'Caption/subtitle file', 'Thumbnail and source/rights notes'],
  },
  game: {
    business: 'Game Studio',
    phases: [
      'Choose 2D or 3D from the task brief; define core loop, controls, win/lose state and target platform.',
      'Write a complete Godot project under game/ with project.godot, scenes, scripts, input map, a launch scene, controls, restart/exit and a concise README.',
      'For 3D, create a Blender source at game/blender/scene.blend or game/blender/create_assets.py (assets/ equivalents accepted); the worker exports and copies generated-assets.glb automatically.',
      'Submit game_2d_pipeline for 2D or game_3d_pipeline for 3D with project_path=game; the single sandbox job imports, headless-tests, validates a PCK and packages a runnable Linux preview with Godot runtime plus project source.',
      'Require the terminal receipt, PCK validation, runtime archive, project archive and launch script; if packaging fails, report the exact worker error and keep the tested source project private.',
      'Prepare a release candidate with version, controls, screenshots, license/asset credits and store-ready description.',
    ],
    requiredActions: ['game_2d_pipeline'],
    qualityGates: [
      'A successful project import and test receipt must match the submitted project and tool version.',
      'Verify launch scene, controls, core gameplay loop, restart/exit and absence of critical runtime errors.',
      'Do not claim a published or sale-ready game without a standalone platform export, rights-cleared assets, platform checklist and explicit release evidence.',
    ],
    deliverables: ['Godot source project', 'Test receipt/log', 'Runnable preview bundle or explicit worker blocker', 'README/control guide', 'Release checklist, screenshots and asset credits'],
  },
  vfx: {
    business: 'VFX & Editing Studio',
    phases: [
      'Break the brief into shots, source assets, scene requirements and intended edit.',
      'Create a Blender scene source at blender/scene.blend or blender/create_assets.py (assets/ equivalents are accepted); include a camera, lighting and animation across the 72-frame preview range.',
      'Submit vfx_pipeline once: the sandbox renders the Blender animation, assembles a 3-second 1280x720 H.264 review cut, adds task-selected procedural placeholder SFX (whoosh/impact/laser/footsteps/ambience/tone), and runs ffprobe QC.',
      'Inspect the returned vfx-review.mp4 and vfx-qc.json; this is a short review preview, not a finished long-form edit or final designed SFX mix.',
      'For final delivery, replace the placeholder tone with authored/licensed SFX and run a separate full-length production render/edit workflow.',
    ],
    requiredActions: ['vfx_pipeline'],
    qualityGates: [
      'Use an explicit Blender scene/script path; never select an arbitrary project file.',
      'Require terminal worker success, vfx-review.mp4, generated-sfx.wav and a passed ffprobe QC receipt.',
      'Label the output as a 3-second review preview and the deterministic tone as placeholder SFX; do not call it a finished commercial video.',
    ],
    deliverables: ['Blender scene/script source', '3-second CGI/VFX review cut', 'Procedural placeholder SFX WAV', 'ffprobe QC receipt and source/rights notes'],
  },
  construction: {
    business: 'Vyom Construction',
    phases: [
      'Confirm site/context, intended use, dimensions, constraints, budget range and assumptions; list missing site data.',
      'Create a scope of work, phased schedule, quantities/Bill of Materials and cost estimate with units and source/date for prices.',
      'Prepare concept drawings or a non-structural 3D model when project files/tools are available.',
      'Build a risk register covering site safety, utilities, permits, materials, weather and dependencies.',
      'Add inspection/quality checkpoints and a change-order log.',
      'Flag structural calculations, permits and safety-critical decisions for review by appropriately licensed local professionals; do not certify or claim physical construction.',
    ],
    requiredActions: [],
    qualityGates: [
      'All quantities show units, assumptions and calculation basis; unknown site data remains marked as unknown.',
      'Estimate separates sourced prices from placeholders and includes contingency assumptions.',
      'No engineering approval, permit approval or real-world construction completion is claimed without independent evidence; structural/safety-critical decisions require a licensed local professional.',
    ],
    deliverables: ['Scope and assumptions', 'Quantity/Bill of Materials estimate', 'Phased schedule', 'Concept drawing/model if requested', 'Risk/safety checklist', 'Professional review items'],
  },
};

export function getCompanyProductionWorkflow(task = {}) {
  const companyId = Number(task.company_id);
  const text = taskText(task);
  let key = null;
  let profile = '';

  const deliverableType = String(task.deliverable_type || '').toLowerCase();
  if (deliverableType === 'game' || (GAME_COMPANIES.has(companyId) && !['video', 'reel', 'anime', 'movie'].includes(deliverableType))) {
    key = 'game';
    profile = has(text, /\b3d\b|three[- ]dimensional|third[- ]person|3d assets/) ? '3d-game' : '2d-game';
  } else if (companyId === 7) {
    key = 'vfx';
    profile = 'vfx-cgi-edit-sfx';
  } else if (companyId === 16 || has(text, /construction|bill of materials|site work|building project/)) {
    key = 'construction';
    profile = 'construction-planning';
  } else if (companyId === 13 || has(text, /social campaign|ad creative|advertisement/)) {
    key = 'video';
    profile = 'social-ad-creative';
  } else if (VIDEO_COMPANIES.has(companyId) || ['video', 'reel', 'anime', 'movie'].includes(deliverableType)) {
    key = 'video';
    profile = videoProfile(text, companyId);
  } else if (has(text, /vfx|cgi|composit|visual effects|sound effects|\bsfx\b|post[- ]production/)) {
    key = 'vfx';
    profile = 'vfx-cgi-edit-sfx';
  }

  if (!key) return null;
  const base = WORKFLOWS[key];
  const companyNames = {
    3: 'Documentary & Archive Studio',
    7: 'VFX & Editing Studio',
    4: 'Royal Film & Movie Studio',
    5: 'Autopolis Cartoon Studio',
    6: 'Video & Content Studio 1',
    10: 'Video & Content Studio 2',
    14: 'Autopolis Anime Studio',
  };
  const workflow = {
    business: key === 'video' && companyNames[companyId] ? companyNames[companyId] : base.business,
    profile,
    renderPipeline: base.renderPipeline || null,
    phases: [...base.phases],
    requiredActions: [...base.requiredActions],
    qualityGates: [...base.qualityGates],
    deliverables: [...base.deliverables],
    releaseChecklist: [...base.qualityGates],
  };

  if (key === 'game' && profile === '3d-game') {
    workflow.requiredActions = ['game_3d_pipeline'];
    workflow.phases.splice(2, 0, 'Create a Blender scene at game/blender/scene.blend or game/blender/create_assets.py (assets/ equivalents accepted). Reference res://assets/generated-assets.glb from the Godot main scene (instantiate it or explain why not), and include camera/light plus a playable core loop. The composite worker exports generated-assets.glb into game/assets/generated-assets.glb, then imports, tests, pack-validates and packages the runnable Godot preview in the same job.');
  }
  if (key === 'video' && profile === 'social-ad-creative') {
    workflow.business = 'Social & Ads Agency';
    workflow.phases = [
      'Confirm campaign objective, audience, placement, format, CTA and brand constraints.',
      'Produce a concept, copy variants, storyboard and rights-cleared creative plan.',
      'Create the ad asset through the available video/image pipeline; keep it private as a draft.',
      'Run format, caption, brand, factual-claim and rights checks; prepare platform-specific exports.',
      'Provide a campaign handoff with creative, copy, targeting assumptions and QC; publishing remains gated by configured account checks.',
    ];
    workflow.profile = 'social-ad-creative';
    workflow.renderPipeline = 'video-renderer';
    workflow.requiredActions = [];
  }

  const videoDeliverables = ['video', 'reel', 'anime', 'movie'];
  if (key === 'vfx' && !videoDeliverables.includes(deliverableType)) {
    workflow.requiredActions = [];
    workflow.renderPipeline = null;
    workflow.phases = [
      'Define the VFX/editing service catalog, supported formats and realistic preview/final-delivery boundaries.',
      'Create representative demo briefs for CGI, compositing, editing, motion graphics and SFX.',
      'Document the production pipeline, review stages, revision policy and private client handoff.',
      'Write portfolio page copy with clearly labelled sample work and no fabricated client claims.',
    ];
    workflow.qualityGates = [
      'Separate capabilities verified by the worker from planned or aspirational services.',
      'Label sample briefs as examples; do not claim a rendered video or finished SFX mix for a planning deliverable.',
      'Keep all draft portfolio content private until owner review.',
    ];
    workflow.deliverables = [
      'VFX/CGI/editing service catalog',
      'Sample demo briefs',
      'Production pipeline and revision policy',
      'Portfolio page copy',
      'Client handoff checklist',
    ];
  }
  if (key === 'game' && deliverableType !== 'game') {
    workflow.requiredActions = [];
    workflow.renderPipeline = null;
    workflow.phases = [
      'Define the game studio services, target genres, supported platforms and production stages.',
      'Prepare a game studio proposal/planning package with scope, milestones, team roles and assumptions.',
      'Describe prototype, QA, asset-rights and release-readiness gates without claiming a playable build.',
      'Prepare a client handoff and estimate template; keep commercial terms as assumptions unless confirmed.',
    ];
    workflow.qualityGates = [
      'Distinguish a design/proposal deliverable from an executed playable game.',
      'Mark estimates, schedules and staffing assumptions clearly.',
      'Do not claim a published or sale-ready game without a verified build and release evidence.',
    ];
    workflow.deliverables = [
      'Game studio services and capabilities',
      'Proposal and milestone plan',
      'Prototype/QA/release checklist',
      'Client handoff and estimate template',
    ];
  }

  return workflow;
}

export function buildCompanyProductionWorkflowPrompt(task = {}) {
  const workflow = getCompanyProductionWorkflow(task);
  if (!workflow) return '';
  const lines = [
    'COMPANY PRODUCTION WORKFLOW — ' + workflow.business + ' (' + workflow.profile + ')',
    'Follow this task-specific production sequence:',
    ...workflow.phases.map((phase, index) => (index + 1) + '. ' + phase),
    'Required deliverables:',
    ...workflow.deliverables.map(item => '- ' + item),
    'Quality gates:',
    ...workflow.qualityGates.map(item => '- ' + item),
    'Render integration: ' + (workflow.renderPipeline || 'no separate renderer configured') + '. For video deliverables, the existing renderer is dispatched after the private script/storyboard draft is saved; the task result and render-job QC status are separate records.',
    'Worker actions to use when the source/input exists and the live worker advertises the feature: ' + (workflow.requiredActions.length ? workflow.requiredActions.join(' → ') : 'No generic media-worker action required for this profile; use the configured pipeline or produce the planning/evidence package.'),
    'Completion evidence rules: a queued/submitted job is not finished; require terminal success, verified receipt and actual artifact. If a video render is asynchronous, distinguish script/draft completion from render/QC completion.',
    'Release/publishing rules: keep customer and test outputs private; do not claim published, sold, built or professionally certified without explicit verified evidence and the applicable release gate.',
  ];
  return lines.join('\n');
}

export function shouldDispatchVideoRenderer(task = {}) {
  const type = String(task.deliverable_type || '').toLowerCase();
  return Number(task.company_id) !== 7 && ['video', 'reel', 'anime', 'movie'].includes(type);
}

const REQUIRED_MEDIA_ARTIFACTS = Object.freeze({
  game_2d_pipeline: [
    'autopolis-godot-runtime.tar.xz',
    'autopolis-game-project.tar.gz',
    'run-game.sh',
    'game-build-receipt.json',
  ],
  game_3d_pipeline: [
    'autopolis-godot-runtime.tar.xz',
    'autopolis-game-project.tar.gz',
    'run-game.sh',
    'game-build-receipt.json',
  ],
  vfx_pipeline: [
    'vfx-review.mp4',
    'generated-sfx.wav',
    'vfx-qc.json',
  ],
});

export function validateRequiredMediaEvidence(workflow, submissions = [], polls = []) {
  const requiredActions = Array.isArray(workflow?.requiredActions) ? workflow.requiredActions : [];
  for (const action of requiredActions) {
    const submission = submissions.find(item => item?.action === action && typeof item.job_id === 'string' && item.job_id.trim());
    if (!submission) return 'Required production action was not dispatched: ' + action;
    const matchingPolls = polls.filter(item => item?.job_id === submission.job_id);
    const completed = matchingPolls.find(item => item?.status === 'succeeded');
    if (!completed) {
      const failed = matchingPolls.find(item => item?.status === 'failed');
      return failed
        ? 'Required production action failed: ' + action + (failed.error ? ' · ' + String(failed.error).slice(0, 240) : '')
        : 'Required production action has no terminal success receipt: ' + action;
    }
    const receipt = completed.receipt && typeof completed.receipt === 'object' ? completed.receipt : null;
    if (!receipt || receipt.runner !== 'github-actions-ephemeral' || receipt.action !== action ||
        !Number.isInteger(Number(receipt.artifact_count)) || Number(receipt.artifact_count) < 1) {
      return 'Required production action has an invalid worker receipt: ' + action;
    }
    const artifacts = Array.isArray(completed.artifacts) ? completed.artifacts : [];
    const validArtifacts = artifacts.filter(item =>
      typeof item?.path === 'string' && item.path.trim() &&
      Number.isSafeInteger(Number(item.size_bytes)) && Number(item.size_bytes) > 0 &&
      /^[a-f0-9]{64}$/i.test(String(item.sha256 || '')));
    if (validArtifacts.length !== artifacts.length || artifacts.length !== Number(receipt.artifact_count)) {
      return 'Required production action artifact metadata is incomplete: ' + action;
    }
    const expected = REQUIRED_MEDIA_ARTIFACTS[action] || [];
    for (const requiredPath of expected) {
      if (!validArtifacts.some(item => item.path.split('/').pop() === requiredPath)) {
        return 'Required production action is missing expected artifact ' + requiredPath + ': ' + action;
      }
    }
  }
  return null;
}
