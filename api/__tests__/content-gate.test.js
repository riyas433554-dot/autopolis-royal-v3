import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateContentGate, evaluateDiversityGate } from '../content-gate.js';

const valid = () => ({
  recipe: {
    agent_id: "agent-83",
    model_route: "tier12-code2d-comedy",
    hook: "0-2s: tiny hero challenges giant",
    beats: [{ duration: 2, action: "challenge" }, { duration: 5, action: "giant reveal" }, { duration: 6, action: "comic reversal" }],
    shots: ["low-angle scale wide", "hero close-up", "giant reaction", "punchline insert"],
    camera: "low-angle wide then fast reaction punch-in",
    transitions: "match cut into punchline",
    caption_style: "large white outlined captions in safe area",
    palette: ["coral", "gold", "deep violet"],
    audio: "original synthesized comedic score; no licensed track",
    pacing: "fast setup, pause before punchline, short hold",
    tools: "Tier 1/2 code-animated 2D animatic; FFmpeg",
    do_not_copy: "no existing anime character, costume, logo or scene",
  },
  agentId: "agent-83",
  modelRoute: "tier12-code2d-comedy",
  profileQc: {
    reviewedBy: "profile-reviewer-02",
    reviewedAt: "2026-12-02T12:00:00Z",
    punchlineBeat: true,
    reactionShot: true,
    distinctFramingCount: 6,
    cameraMoveVerified: true,
    layeredParallaxVerified: true,
    captionsReadable: true,
    hookVisualAt2s: true,
    audioReviewed: true,
    audioType: 'music',
  },
  profile: 'cute-anime-cartoon-comedy',
  template: 'chibi-punchline-v2',
  seed: 'agent-83-seed-109',
  title: 'Tiny hero solves the giant snack problem',
  description: 'Original short about a tiny hero sharing a biscuit with a giant.',
  script: 'A tiny hero guards the village snack stand. A giant arrives and asks for one tiny biscuit. The hero salutes and shares it.',
  captions: 'Tiny hero guards the snack stand. Giant asks for one biscuit. Hero shares it.',
  analysis: {
    durationSeconds: 18, sceneCount: 6, textOnlyFramePct: 12, motionScore: 0.08,
    perSecondFrameDiff: Array(18).fill(0.025),
    motionBar: { passed: true, shotCount: 6, lowMotionRatio: 0, perSecondFrameDiff: Array(18).fill(0.025) },
    maxFrozenSeconds: 0.4, blackFramePct: 0.2, audioRmsDb: -22,
    loudnessLufs: -16, aspectRatio: 9 / 16, hookVisualAt2s: true,
    captionReadable: true, captionSafeArea: true, sampledFrames: 8,
    analyzerVersion: 'ffmpeg-scene-analyzer-test-1',
  },
  compliance: {
    realPersonLikeness: false, copyrightedIp: false, musicRights: 'original',
    realisticAi: false, aiDisclosurePresent: false,
  },
  metadata: { titleUnique: true, descriptionUnique: true, thumbnailUnique: true },
  keyframePHash: '0123456789abcdef',
  thumbnailPHash: '0123456789abcdef',
  keyframePHashes: Array(8).fill('0123456789abcdef'),
  colorHistogram: [0.1, 0.2, 0.3, 0.4, 0.1, 0.2, 0.3, 0.4],
  shotLengthDistribution: [0.2, 0.2, 0.25, 0.15, 0.2],
});

test('valid evidence can only become a draft-ready owner review, never publish', () => {
  const result = evaluateContentGate(valid(), [], { nowMs: Date.parse('2026-12-02T00:00:00Z') });
  assert.equal(result.passed, true);
  assert.equal(result.draftAllowed, true);
  assert.equal(result.publishAllowed, false);
  assert.equal(result.status, 'draft_ready_owner_review');
});

test('negative test: text-card slideshow is rejected', () => {
  const candidate = valid();
  candidate.analysis.textOnlyFramePct = 48;
  candidate.analysis.motionScore = 0.001;
  candidate.analysis.sceneCount = 2;
  const result = evaluateContentGate(candidate, []);
  assert.equal(result.passed, false);
  assert.ok(result.reasons.some(r => r.code === 'text_only_frame_ratio'));
  assert.ok(result.reasons.some(r => r.code === 'frozen_or_static_video'));
  assert.ok(result.reasons.some(r => r.code === 'insufficient_scenes'));
});

test('negative test: silent video is rejected', () => {
  const candidate = valid();
  candidate.analysis.audioRmsDb = -90;
  const result = evaluateContentGate(candidate, []);
  assert.ok(result.reasons.some(r => r.code === 'silent_or_near_silent_audio'));
});

test('negative test: frozen video is rejected', () => {
  const candidate = valid();
  candidate.analysis.motionScore = 0;
  candidate.analysis.maxFrozenSeconds = 15;
  const result = evaluateContentGate(candidate, []);
  assert.ok(result.reasons.some(r => r.code === 'frozen_or_static_video'));
  assert.ok(result.reasons.some(r => r.code === 'frozen_segment_too_long'));
});

test('negative test: black video is rejected', () => {
  const candidate = valid();
  candidate.analysis.blackFramePct = 100;
  const result = evaluateContentGate(candidate, []);
  assert.ok(result.reasons.some(r => r.code === 'black_video_or_excess_black_frames'));
});

test('negative test: duplicate video is rejected by keyframe and text similarity', () => {
  const candidate = valid();
  const prior = { ...candidate, videoId: 'previous-001', createdAt: '2026-12-01T12:00:00Z' };
  const result = evaluateDiversityGate(candidate, [prior], { nowMs: Date.parse('2026-12-02T12:00:00Z') });
  assert.equal(result.passed, false);
  assert.ok(result.reasons.some(r => r.code === 'near_duplicate_keyframe'));
  assert.ok(result.reasons.some(r => r.code === 'script_ngram_too_similar'));
});

test('same profile/template within 7 days is rejected', () => {
  const candidate = valid();
  const prior = { profile: candidate.profile, template: candidate.template, createdAt: '2026-12-01T12:00:00Z', videoId: 'recent-002' };
  const result = evaluateDiversityGate(candidate, [prior], { nowMs: Date.parse('2026-12-02T12:00:00Z') });
  assert.ok(result.reasons.some(r => r.code === 'profile_template_repeat_7d'));
});

test('only last 20 history entries are compared', () => {
  const candidate = valid();
  const history = Array.from({ length: 25 }, (_, i) => ({ videoId: String(i), title: 'unrelated '+i, createdAt: '2026-11-01T00:00:00Z' }));
  const result = evaluateDiversityGate(candidate, history);
  assert.equal(result.comparedVideoCount, 20);
});


test('diversity gate fails closed when recent history has no visual fingerprints', () => {
  const candidate = valid();
  const prior = { videoId: 'legacy-without-fingerprint', title: 'Older published video', script: 'Different older script', createdAt: '2026-11-01T00:00:00Z' };
  const result = evaluateDiversityGate(candidate, [prior]);
  assert.ok(result.reasons.some(r => r.code === 'history_fingerprint_missing'));
});

test('profile duration outside recipe range is rejected', () => {
  const candidate = valid();
  candidate.analysis.durationSeconds = 10;
  const result = evaluateContentGate(candidate, []);
  assert.ok(result.reasons.some(r => r.code === 'profile_duration_out_of_range'));
});

test('negative test: incomplete reel recipe is rejected before draft readiness', () => {
  const candidate = valid();
  candidate.recipe.shots = [];
  const result = evaluateContentGate(candidate, []);
  assert.equal(result.draftAllowed, false);
  assert.ok(result.reasons.some(r => r.code === 'recipe_missing_shots'));
});

test('negative test: repeated shot list is rejected as a generic template', () => {
  const candidate = valid();
  candidate.recipe.shots = ["wide", "wide", "wide", "wide"];
  const result = evaluateContentGate(candidate, []);
  assert.ok(result.reasons.some(r => r.code === 'recipe_shots_not_distinct'));
});

test('profile-specific visual QC cannot be skipped', () => {
  const candidate = valid();
  delete candidate.profileQc.reactionShot;
  const result = evaluateContentGate(candidate, []);
  assert.ok(result.reasons.some(r => r.code === 'profile_qc_check_failed' && r.detail.check === 'reactionShot'));
});

test('profile-specific visual QC requires reviewer and timestamp', () => {
  const candidate = valid();
  candidate.profileQc.reviewedBy = '';
  const result = evaluateContentGate(candidate, []);
  assert.ok(result.reasons.some(r => r.code === 'profile_qc_review_missing'));
});

test('creator agent cannot self-certify profile QC', () => {
  const candidate = valid();
  candidate.profileQc.reviewedBy = candidate.agentId;
  const result = evaluateContentGate(candidate, []);
  assert.ok(result.reasons.some(r => r.code === 'profile_qc_self_review'));
});

test('missing agent or model route rejects draft readiness', () => {
  const candidate = valid();
  candidate.modelRoute = '';
  const result = evaluateContentGate(candidate, []);
  assert.ok(result.reasons.some(r => r.code === 'missing_agent_or_model_route'));
});

test('reused recipe seed is rejected in diversity history', () => {
  const candidate = valid();
  const prior = { ...candidate, videoId: 'seed-repeat', createdAt: '2026-12-01T12:00:00Z' };
  const result = evaluateDiversityGate(candidate, [prior], { nowMs: Date.parse('2026-12-02T12:00:00Z') });
  assert.ok(result.reasons.some(r => r.code === 'recipe_seed_reused'));
});


test('negative test: motion bar rejects static slide sequences', () => {
  const candidate = valid();
  candidate.analysis.motionBar = { passed: false, shotCount: 1, lowMotionRatio: 1, perSecondFrameDiff: Array(18).fill(0) };
  candidate.analysis.perSecondFrameDiff = Array(18).fill(0);
  candidate.analysis.sceneCount = 1;
  const result = evaluateContentGate(candidate, []);
  assert.ok(result.reasons.some(r => r.code === 'motion_bar_not_passed'));
  assert.ok(result.reasons.some(r => r.code === 'motion_bar_insufficient_shots'));
  assert.ok(result.reasons.some(r => r.code === 'motion_bar_static_slides'));
});

test('negative test: motion bar fails when camera move or parallax is unverified', () => {
  const candidate = valid();
  candidate.profileQc.cameraMoveVerified = false;
  candidate.profileQc.layeredParallaxVerified = false;
  const result = evaluateContentGate(candidate, []);
  assert.ok(result.reasons.some(r => r.code === 'motion_bar_camera_move_unverified'));
  assert.ok(result.reasons.some(r => r.code === 'motion_bar_parallax_unverified'));
});
