const DEFAULTS = {
  minScenes: 6,
  maxTextOnlyFramePct: 30,
  minMotionScore: 0.004,
  maxFrozenSeconds: 1.8,
  maxBlackFramePct: 3,
  minAudioRmsDb: -55,
  minLoudnessLufs: -24,
  maxLoudnessLufs: -10,
  aspectRatio: 9 / 16,
  aspectRatioTolerance: 0.045,
  historyLimit: 20,
  repeatWindowDays: 7,
  phashSimilarityReject: 0.92,
  histogramSimilarityReject: 0.985,
  shotDistributionSimilarityReject: 0.94,
  scriptSimilarityReject: 0.78,
  captionSimilarityReject: 0.78,
  titleSimilarityReject: 0.78,
  descriptionSimilarityReject: 0.78,
  thumbnailPHashReject: 0.92,
};

function words(value = '') {
  return String(value).toLowerCase().normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/).filter(Boolean);
}

function ngrams(value, n = 3) {
  const list = words(value);
  const result = new Set();
  if (list.length <= n) {
    if (list.length) result.add(list.join(' '));
    return result;
  }
  for (let i = 0; i <= list.length - n; i++) result.add(list.slice(i, i + n).join(' '));
  return result;
}

export function jaccardSimilarity(a, b) {
  const left = a instanceof Set ? a : new Set(a || []);
  const right = b instanceof Set ? b : new Set(b || []);
  if (!left.size && !right.size) return 1;
  let intersection = 0;
  for (const value of left) if (right.has(value)) intersection++;
  return intersection / (left.size + right.size - intersection || 1);
}

function textSimilarity(a, b) {
  if (!words(a).length || !words(b).length) return 0;
  return jaccardSimilarity(ngrams(a), ngrams(b));
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return null;
  let dot = 0, left = 0, right = 0;
  for (let i = 0; i < a.length; i++) {
    const x = Number(a[i]), y = Number(b[i]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    dot += x * y; left += x * x; right += y * y;
  }
  if (!left || !right) return left === right ? 1 : 0;
  return dot / Math.sqrt(left * right);
}

function distributionSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return null;
  const leftSum = a.reduce((sum, v) => sum + Number(v || 0), 0);
  const rightSum = b.reduce((sum, v) => sum + Number(v || 0), 0);
  if (leftSum <= 0 || rightSum <= 0) return null;
  const distance = a.reduce((sum, v, i) => sum + Math.abs(Number(v || 0) / leftSum - Number(b[i] || 0) / rightSum), 0);
  return Math.max(0, 1 - distance / 2);
}

function hammingDistanceHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length || !/^[a-f0-9]+$/i.test(a) || !/^[a-f0-9]+$/i.test(b)) return null;
  let distance = 0;
  for (let i = 0; i < a.length; i++) {
    let value = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (value) { distance += value & 1; value >>>= 1; }
  }
  return distance;
}

function numeric(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

const PROFILE_DURATION_RANGES = {
  'anime-cinematic-scenic': [20, 30],
  'epic-creature-scale': [18, 28],
  'cute-anime-cartoon-comedy': [12, 20],
  'cartoon-music-education': [15, 25],
  'anime-school-slice-of-life': [20, 30],
  'live-action-cinematic': [20, 30],
  'casual-home-video-realism': [10, 20],
  'desi-remix-comedy': [12, 20],
  'game-feel-car-speed-edit': [15, 25],
  'vfx-trick': [10, 20],
  'typographic-explainer': [15, 30],
  'talking-head-inserts': [20, 35],
};

const PROFILE_QC_REQUIREMENTS = {
  'anime-cinematic-scenic': ['noDialogue', 'musicDrivenMotion', 'portalReflectionShot'],
  'epic-creature-scale': ['scaleContrast', 'lowAngleWide'],
  'cute-anime-cartoon-comedy': ['punchlineBeat', 'reactionShot'],
  'cartoon-music-education': ['lyricsCaptionSync', 'pronunciationReviewed', 'loopableEnding'],
  'anime-school-slice-of-life': ['characterContinuity', 'emotionalBeat', 'twistBeat'],
  'live-action-cinematic': ['characterBible', 'locationBible', 'shotContinuity', 'tierLabelHonest'],
  'casual-home-video-realism': ['handheldLook', 'naturalLight', 'realisticAiDisclosure'],
  'desi-remix-comedy': ['originalCharacters', 'desiSetting', 'comicReversal'],
  'game-feel-car-speed-edit': ['driftMotion', 'fovWarp'],
  'vfx-trick': ['trackingVerified', 'occlusionVerified', 'cleanPlate'],
  'typographic-explainer': ['citationVisible', 'largeContrastType', 'ctaPresent'],
  'talking-head-inserts': ['consentVerified', 'insertsRelevant', 'speakerContinuity'],
};

function fail(reasons, code, detail) {
  reasons.push({ code, detail });
}

export function evaluateDiversityGate(candidate, history = [], options = {}) {
  const cfg = { ...DEFAULTS, ...options };
  const recent = (Array.isArray(history) ? history : []).slice(0, cfg.historyLimit);
  const reasons = [];
  const comparisons = [];
  if (typeof candidate?.thumbnailPHash !== 'string' || !/^[a-f0-9]{16,}$/i.test(candidate.thumbnailPHash)) {
    fail(reasons, 'missing_thumbnail_phash', 'thumbnail perceptual hash required');
  }
  if (typeof candidate?.keyframePHash !== 'string' || !/^[a-f0-9]{16,}$/i.test(candidate.keyframePHash)) {
    fail(reasons, 'missing_keyframe_phash', 'hex perceptual hash required');
  }
  if (!Array.isArray(candidate?.keyframePHashes) || candidate.keyframePHashes.length < 8 || candidate.keyframePHashes.some(value => typeof value !== 'string' || !/^[a-f0-9]{16,}$/i.test(value))) {
    fail(reasons, 'missing_keyframe_phash_set', '8 valid keyframe perceptual hashes required');
  }
  if (!Array.isArray(candidate?.colorHistogram) || candidate.colorHistogram.length < 8) {
    fail(reasons, 'missing_color_histogram', 'at least 8 histogram bins required');
  }
  if (!Array.isArray(candidate?.shotLengthDistribution) || candidate.shotLengthDistribution.length < 3 ||
      candidate.shotLengthDistribution.some(value => !numeric(value) || value < 0)) {
    fail(reasons, 'missing_shot_length_distribution', 'at least 3 finite nonnegative bins required');
  }
  const now = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const repeatWindowMs = cfg.repeatWindowDays * 24 * 60 * 60 * 1000;

  for (const prior of recent) {
    const comparison = { videoId: prior.videoId ?? prior.id ?? null, similarities: {} };
    if (candidate.seed && prior.seed === candidate.seed) {
      fail(reasons, 'recipe_seed_reused', { videoId: comparison.videoId, seed: candidate.seed });
    }
    const profileSame = candidate.profile && prior.profile === candidate.profile;
    const templateSame = candidate.template && prior.template === candidate.template;
    const priorTime = Date.parse(prior.createdAt || prior.created_at || '');
    if (profileSame && templateSame && Number.isFinite(priorTime) && now - priorTime >= 0 && now - priorTime < repeatWindowMs) {
      fail(reasons, 'profile_template_repeat_7d', { profile: candidate.profile, template: candidate.template, videoId: comparison.videoId });
    }

    const candidateHashes = Array.isArray(candidate.keyframePHashes) ? candidate.keyframePHashes : [candidate.keyframePHash];
    const priorHashes = Array.isArray(prior.keyframePHashes) ? prior.keyframePHashes : [prior.keyframePHash];
    if (!priorHashes.some(value => typeof value === 'string' && value)) {
      fail(reasons, 'history_fingerprint_missing', { videoId: comparison.videoId, field: 'keyframePHash' });
    } else {
      let bestSimilarity = 0;
      for (const left of candidateHashes) for (const right of priorHashes) {
        const distance = hammingDistanceHex(left, right);
        if (distance !== null) bestSimilarity = Math.max(bestSimilarity, 1 - distance / (left.length * 4));
      }
      comparison.similarities.phash = bestSimilarity;
      if (bestSimilarity >= cfg.phashSimilarityReject) fail(reasons, 'near_duplicate_keyframe', { videoId: comparison.videoId, similarity: bestSimilarity });
    }
    if (!Array.isArray(prior.colorHistogram) || prior.colorHistogram.length < 8) fail(reasons, 'history_fingerprint_missing', { videoId: comparison.videoId, field: 'colorHistogram' });
    if (!Array.isArray(prior.shotLengthDistribution) || prior.shotLengthDistribution.length < 3) fail(reasons, 'history_fingerprint_missing', { videoId: comparison.videoId, field: 'shotLengthDistribution' });
    const histogram = cosineSimilarity(candidate.colorHistogram, prior.colorHistogram);
    if (histogram !== null) {
      comparison.similarities.colorHistogram = histogram;
      if (histogram >= cfg.histogramSimilarityReject) fail(reasons, 'color_histogram_too_similar', { videoId: comparison.videoId, similarity: histogram });
    }
    const shots = distributionSimilarity(candidate.shotLengthDistribution, prior.shotLengthDistribution);
    if (shots !== null) {
      comparison.similarities.shotLengths = shots;
      if (shots >= cfg.shotDistributionSimilarityReject) fail(reasons, 'shot_length_pattern_too_similar', { videoId: comparison.videoId, similarity: shots });
    }
    const script = textSimilarity(candidate.script, prior.script);
    comparison.similarities.script = script;
    if (script >= cfg.scriptSimilarityReject) fail(reasons, 'script_ngram_too_similar', { videoId: comparison.videoId, similarity: script });
    const captions = textSimilarity(candidate.captions, prior.captions);
    comparison.similarities.captions = captions;
    if (captions >= cfg.captionSimilarityReject) fail(reasons, 'caption_ngram_too_similar', { videoId: comparison.videoId, similarity: captions });
    const description = textSimilarity(candidate.description, prior.description);
    comparison.similarities.description = description;
    if (description >= cfg.descriptionSimilarityReject) fail(reasons, 'description_too_similar', { videoId: comparison.videoId, similarity: description });
    if (typeof prior.description !== 'string' || !prior.description.trim()) {
      fail(reasons, 'history_fingerprint_missing', { videoId: comparison.videoId, field: 'description' });
    }
    const thumbnailDistance = hammingDistanceHex(candidate.thumbnailPHash, prior.thumbnailPHash);
    if (thumbnailDistance === null) {
      fail(reasons, 'history_fingerprint_missing', { videoId: comparison.videoId, field: 'thumbnailPHash' });
    } else {
      const thumbnailSimilarity = 1 - thumbnailDistance / (candidate.thumbnailPHash.length * 4);
      comparison.similarities.thumbnail = thumbnailSimilarity;
      if (thumbnailSimilarity >= cfg.thumbnailPHashReject) fail(reasons, 'near_duplicate_thumbnail', { videoId: comparison.videoId, similarity: thumbnailSimilarity });
    }

    const title = textSimilarity(candidate.title, prior.title);
    comparison.similarities.title = title;
    if (title >= cfg.titleSimilarityReject) fail(reasons, 'title_too_similar', { videoId: comparison.videoId, similarity: title });
    comparisons.push(comparison);
  }

  return { passed: reasons.length === 0, reasons, comparisons, comparedVideoCount: recent.length };
}

export function evaluateContentGate(candidate, history = [], options = {}) {
  const cfg = { ...DEFAULTS, ...options };
  const reasons = [];
  const m = candidate?.analysis || {};
  const compliance = candidate?.compliance || {};
  const profileQc = candidate?.profileQc && typeof candidate.profileQc === 'object' ? candidate.profileQc : {};
  const profileRequirements = PROFILE_QC_REQUIREMENTS[candidate?.profile] || [];
  if (typeof profileQc.reviewedBy !== 'string' || !profileQc.reviewedBy.trim() ||
      typeof profileQc.reviewedAt !== 'string' || !Number.isFinite(Date.parse(profileQc.reviewedAt))) {
    fail(reasons, 'profile_qc_review_missing', 'profile-specific visual QC needs reviewer identity and timestamp');
  }
  if (candidate?.agentId && profileQc.reviewedBy === candidate.agentId) {
    fail(reasons, 'profile_qc_self_review', 'creator agent cannot certify its own profile-specific QC');
  }
  for (const check of profileRequirements) {
    if (profileQc[check] !== true) fail(reasons, 'profile_qc_check_failed', { profile: candidate?.profile, check });
  }
  if (profileQc.cameraMoveVerified !== true) fail(reasons, 'motion_bar_camera_move_unverified');
  if (profileQc.layeredParallaxVerified !== true) fail(reasons, 'motion_bar_parallax_unverified');
  if (!numeric(profileQc.distinctFramingCount) || profileQc.distinctFramingCount < 6) {
    fail(reasons, 'motion_bar_framing_review_failed', { actual: profileQc.distinctFramingCount, minimum: 6 });
  }
  if (profileQc.captionsReadable !== true) fail(reasons, 'motion_bar_captions_unreadable');
  if (profileQc.audioReviewed !== true || !['music', 'sfx', 'voice'].includes(profileQc.audioType)) {
    fail(reasons, 'motion_bar_audio_type_unreviewed');
  }
  if (candidate?.profile === 'game-feel-car-speed-edit' &&
      profileQc.godotRenderVerified !== true && profileQc.animaticLabeled !== true) {
    fail(reasons, 'game_render_tier_unverified', 'Godot Movie Maker output must be verified or clearly labeled ANIMATIC');
  }
  const metadata = candidate?.metadata || {};
  if (!candidate?.profile || !candidate?.template || !candidate?.seed) fail(reasons, 'missing_recipe_identity', 'profile/template/seed required');
  if (typeof candidate?.agentId !== 'string' || !candidate.agentId.trim() ||
      typeof candidate?.modelRoute !== 'string' || !candidate.modelRoute.trim()) {
    fail(reasons, 'missing_agent_or_model_route', 'assigned agent and explicit model route required');
  }

  const recipe = candidate?.recipe && typeof candidate.recipe === 'object' ? candidate.recipe : {};
  const recipeText = value => typeof value === 'string' ? value.trim().length > 0 : Array.isArray(value) ? value.length > 0 : value && typeof value === 'object' ? Object.keys(value).length > 0 : false;
  if (!recipeText(recipe.agent_id) || !recipeText(recipe.model_route)) {
    fail(reasons, 'recipe_missing_agent_or_model_route', 'recipe must include assigned agent_id and model_route');
  }

  if (!recipeText(recipe.hook)) fail(reasons, 'recipe_missing_hook', 'hook must define the 0-2 second opening');
  if (!Array.isArray(recipe.beats) || recipe.beats.length < 3) {
    fail(reasons, 'recipe_missing_beats', 'at least 3 story beats required');
  } else {
    const beatEvents = recipe.beats.map(beat => typeof beat === 'string' ? beat : (beat?.event || beat?.action || beat?.description || '')).map(value => String(value).trim()).filter(Boolean);
    if (new Set(beatEvents).size < 3) fail(reasons, 'recipe_beats_not_distinct', 'at least 3 distinct beat events required');
  }
  if (!Array.isArray(recipe.shots) || recipe.shots.length < 3) {
    fail(reasons, 'recipe_missing_shots', 'at least 3 distinct shot instructions required');
  } else {
    const shotTypes = recipe.shots.map(shot => typeof shot === 'string' ? shot : JSON.stringify(shot)).map(value => String(value).trim()).filter(Boolean);
    if (new Set(shotTypes).size < 3) fail(reasons, 'recipe_shots_not_distinct', 'at least 3 distinct shot types required');
  }
  if (!recipeText(recipe.camera)) fail(reasons, 'recipe_missing_camera', 'camera direction required');
  if (!recipeText(recipe.transitions)) fail(reasons, 'recipe_missing_transitions', 'transition plan required');
  if (!recipeText(recipe.caption_style)) fail(reasons, 'recipe_missing_caption_style', 'caption style required');
  if (!Array.isArray(recipe.palette) || recipe.palette.length < 2) fail(reasons, 'recipe_missing_palette', 'at least 2 palette colors required');
  if (!recipeText(recipe.audio)) fail(reasons, 'recipe_missing_audio', 'audio style and rights source required');
  if (!recipeText(recipe.pacing)) fail(reasons, 'recipe_missing_pacing', 'profile-specific pacing required');
  if (!recipeText(recipe.tools)) fail(reasons, 'recipe_missing_tools', 'honest tools/tier disclosure required');
  if (!recipeText(recipe.do_not_copy)) fail(reasons, 'recipe_missing_do_not_copy', 'reference technique boundaries required');

  if (!String(candidate?.title || '').trim() || !String(candidate?.script || '').trim() || !String(candidate?.description || '').trim()) fail(reasons, 'missing_content_text', 'title, description and original script are required');
  if (!numeric(m.durationSeconds) || m.durationSeconds <= 0) fail(reasons, 'invalid_duration', m.durationSeconds);
  const durationRange = PROFILE_DURATION_RANGES[candidate?.profile];
  if (durationRange && numeric(m.durationSeconds) &&
      (m.durationSeconds < durationRange[0] || m.durationSeconds > durationRange[1])) {
    fail(reasons, 'profile_duration_out_of_range', { actual: m.durationSeconds, range: durationRange, profile: candidate.profile });
  }
  if (!durationRange) fail(reasons, 'unknown_content_profile', candidate?.profile || null);
  if (!numeric(m.sceneCount) || m.sceneCount < cfg.minScenes) fail(reasons, 'insufficient_scenes', { actual: m.sceneCount, minimum: cfg.minScenes });
  const motionBar = m.motionBar && typeof m.motionBar === 'object' ? m.motionBar : {};
  if (motionBar.passed !== true) fail(reasons, 'motion_bar_not_passed', motionBar.reasons || null);
  if (!numeric(motionBar.shotCount) || motionBar.shotCount < 6) {
    fail(reasons, 'motion_bar_insufficient_shots', { actual: motionBar.shotCount, minimum: 6 });
  }
  if (!Array.isArray(m.perSecondFrameDiff) || m.perSecondFrameDiff.length < Math.floor(m.durationSeconds)) {
    fail(reasons, 'motion_bar_missing_per_second_metrics', { actual: m.perSecondFrameDiff?.length, minimum: Math.floor(m.durationSeconds) });
  } else {
    const diffs = m.perSecondFrameDiff.map(Number);
    if (diffs.some(value => !Number.isFinite(value) || value < 0)) {
      fail(reasons, 'motion_bar_invalid_per_second_metrics');
    } else {
      const low = diffs.map(value => value < 0.01);
      const lowRatio = low.filter(Boolean).length / Math.max(1, low.length);
      let run = 0, longestRun = 0;
      for (const isLow of low) {
        run = isLow ? run + 1 : 0;
        longestRun = Math.max(longestRun, run);
      }
      if (lowRatio > 0.20 || longestRun >= 2) {
        fail(reasons, 'motion_bar_static_slides', { lowMotionRatio: lowRatio, longestLowMotionRunSeconds: longestRun, threshold: 0.01 });
      }
    }
  }
  if (!numeric(m.textOnlyFramePct) || m.textOnlyFramePct >= cfg.maxTextOnlyFramePct) fail(reasons, 'text_only_frame_ratio', { actual: m.textOnlyFramePct, maximumExclusive: cfg.maxTextOnlyFramePct });
  if (!numeric(m.motionScore) || m.motionScore < cfg.minMotionScore) fail(reasons, 'frozen_or_static_video', { actual: m.motionScore, minimum: cfg.minMotionScore });
  if (!numeric(m.maxFrozenSeconds) || m.maxFrozenSeconds > cfg.maxFrozenSeconds) fail(reasons, 'frozen_segment_too_long', { actual: m.maxFrozenSeconds, maximum: cfg.maxFrozenSeconds });
  if (!numeric(m.blackFramePct) || m.blackFramePct > cfg.maxBlackFramePct) fail(reasons, 'black_video_or_excess_black_frames', { actual: m.blackFramePct, maximum: cfg.maxBlackFramePct });
  if (!numeric(m.audioRmsDb) || m.audioRmsDb <= cfg.minAudioRmsDb) fail(reasons, 'silent_or_near_silent_audio', { actual: m.audioRmsDb, minimumExclusive: cfg.minAudioRmsDb });
  if (!numeric(m.loudnessLufs) || m.loudnessLufs < cfg.minLoudnessLufs || m.loudnessLufs > cfg.maxLoudnessLufs) fail(reasons, 'audio_loudness_out_of_range', { actual: m.loudnessLufs, range: [cfg.minLoudnessLufs, cfg.maxLoudnessLufs] });
  if (!numeric(m.aspectRatio) || Math.abs(m.aspectRatio - cfg.aspectRatio) > cfg.aspectRatioTolerance) fail(reasons, 'aspect_ratio_not_9_16', { actual: m.aspectRatio, expected: cfg.aspectRatio });
  if (m.hookVisualAt2s !== true) fail(reasons, 'missing_visual_hook_0_2s');
  if (m.captionReadable !== true) fail(reasons, 'captions_unreadable');
  if (m.captionSafeArea !== true) fail(reasons, 'captions_outside_safe_area');
  if (!numeric(m.sampledFrames) || m.sampledFrames < 8) fail(reasons, 'insufficient_keyframe_samples', { actual: m.sampledFrames, minimum: 8 });
  if (!m.analyzerVersion) fail(reasons, 'missing_analyzer_provenance');

  if (compliance.realPersonLikeness !== false) fail(reasons, 'real_person_likeness_not_cleared');
  if (compliance.copyrightedIp !== false) fail(reasons, 'copyrighted_ip_not_cleared');
  if (compliance.musicRights !== 'cc0' && compliance.musicRights !== 'licensed' && compliance.musicRights !== 'original') fail(reasons, 'music_rights_not_cleared');
  if (compliance.realisticAi === true && compliance.aiDisclosurePresent !== true) fail(reasons, 'realistic_ai_disclosure_missing');
  if (metadata.titleUnique !== true) fail(reasons, 'title_not_unique');
  if (metadata.descriptionUnique !== true) fail(reasons, 'description_not_unique');
  if (metadata.thumbnailUnique !== true) fail(reasons, 'thumbnail_not_unique');

  const diversity = evaluateDiversityGate(candidate, history, options);
  for (const reason of diversity.reasons) reasons.push(reason);
  return {
    passed: reasons.length === 0,
    draftAllowed: reasons.length === 0,
    publishAllowed: false,
    status: reasons.length === 0 ? 'draft_ready_owner_review' : 'rejected',
    reasons,
    diversity: { passed: diversity.passed, comparedVideoCount: diversity.comparedVideoCount, comparisons: diversity.comparisons },
    metrics: m,
    thresholds: cfg,
  };
}
