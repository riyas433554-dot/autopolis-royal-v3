import numpy as np

from content_analyzer import analyze_frame_sequence


def frame(color, shift=0):
    image = np.zeros((112, 64, 3), dtype=np.uint8)
    image[:] = color
    x = max(0, min(56, shift))
    image[25:70, x:x + 8] = (255, 255, 255)
    return image


def test_scene_detector_finds_four_distinct_histogram_scenes():
    frames = []
    colors = [(20, 30, 80), (30, 150, 170), (190, 80, 40), (40, 150, 60)]
    for color in colors:
        frames.extend([frame(color, x) for x in (0, 4, 8, 12)])
    metrics = analyze_frame_sequence(frames, sample_rate=2)
    assert metrics["sceneCount"] >= 4


def test_motion_metric_detects_moving_subject():
    frames = [frame((30, 40, 60), shift) for shift in (0, 8, 16, 24, 32, 40)]
    metrics = analyze_frame_sequence(frames, sample_rate=2)
    assert metrics["motionScore"] > 0.004


def test_frozen_sequence_reports_long_frozen_segment():
    frozen = frame((40, 60, 80), 10)
    metrics = analyze_frame_sequence([frozen.copy() for _ in range(12)], sample_rate=2)
    assert metrics["motionScore"] == 0
    assert metrics["maxFrozenSeconds"] >= 5


def test_black_sequence_is_detected():
    black = np.zeros((112, 64, 3), dtype=np.uint8)
    metrics = analyze_frame_sequence([black.copy() for _ in range(8)], sample_rate=2)
    assert metrics["blackFramePct"] == 100

from content_profile_router import (
    build_profile_prompt, get_profile, profile_audio_mode, profile_provider,
    validate_recipe_provider_route, validate_renderer_profile,
)


def test_profile_prompts_are_distinct_and_profile_specific():
    recipe = {
        "agent_id": "agent-17",
        "model_route": "hf-video-route-scenic",
        "hook": "0-2s original portal hook",
        "beats": [{"event": "open"}, {"event": "approach"}, {"event": "reveal"}],
        "shots": ["extreme wide", "traveller low angle", "portal close-up"],
        "camera": "slow parallax",
        "transitions": ["portal match cut"],
        "caption_style": "none",
        "palette": ["cyan", "peach"],
        "audio": "original music, no dialogue",
        "pacing": "slow music-driven",
        "tools": "Tier 1/2 animatic",
        "do_not_copy": ["no copied frames or character designs"],
        "seed": "s1",
    }
    scenic = build_profile_prompt("anime-cinematic-scenic", "A traveller finds a door", recipe)
    comedy_recipe = {
        **recipe,
        "hook": "0-2s tiny hero challenge",
        "shots": ["hero wide", "villain reveal", "punchline close-up"],
        "seed": "s2",
        "palette": ["red", "gold"],
    }
    comedy = build_profile_prompt("cute-anime-cartoon-comedy", "A tiny hero meets a giant", comedy_recipe)
    assert scenic != comedy
    assert "painterly" in scenic.lower()
    assert "chibi" in comedy.lower()


def test_unknown_profile_has_no_generic_fallback():
    try:
        get_profile("generic-cinematic")
    except ValueError as exc:
        assert "Unknown content profile" in str(exc)
    else:
        raise AssertionError("unknown profile must fail closed")


def test_generic_text_card_renderer_is_restricted_to_typographic_profile():
    validate_renderer_profile("typographic-explainer", "motion_graphics")
    try:
        validate_renderer_profile("anime-cinematic-scenic", "motion_graphics")
    except ValueError as exc:
        assert "only allowed" in str(exc)
    else:
        raise AssertionError("non-typographic profile must not use generic text cards")


def test_no_dialogue_profiles_use_music_mode():
    assert profile_audio_mode("anime-cinematic-scenic") == "music_only"
    assert profile_audio_mode("epic-creature-scale") == "music_only"
    assert profile_audio_mode("cute-anime-cartoon-comedy") == "narration"


def test_profile_provider_map_selects_profile_route():
    routes = {
        "anime-cinematic-scenic": "hf_zerogpu",
        "epic-creature-scale": "agnes_video",
    }
    assert profile_provider("anime-cinematic-scenic", {"VIDEO_PROFILE_PROVIDER_MAP": __import__("json").dumps(routes)}) == "hf_zerogpu"
    assert profile_provider("epic-creature-scale", {"VIDEO_PROFILE_PROVIDER_MAP": __import__("json").dumps(routes)}) == "agnes_video"

def test_profile_provider_refuses_global_fallback():
    try:
        profile_provider("anime-cinematic-scenic", {})
    except ValueError as exc:
        assert "VIDEO_PROFILE_PROVIDER_MAP is required" in str(exc)
    else:
        raise AssertionError("global provider fallback must be disabled")

def test_profile_prompt_consumes_complete_reel_recipe_card():
    recipe = {
        "agent_id": "agent-42",
        "model_route": "tier12-animatic-route",
        "seed": "agent-42-profile-scenic",
        "palette": ["indigo", "peach"],
        "hook": "0-2s: tiny traveller sees a glowing door",
        "beats": [{"duration": 2, "action": "hook"}, {"duration": 8, "action": "approach"}, {"duration": 10, "action": "portal reveal"}],
        "shots": ["extreme wide", "traveller low angle", "reflection close-up"],
        "camera": "wide establishing then low-angle push",
        "transitions": "slow dissolve then light flare",
        "caption_style": "no captions",
        "audio": "original synth score, no dialogue",
        "pacing": "slow awe shots with a short reveal",
        "tools": "Tier 1/2 animatic",
        "do_not_copy": "no copied frames, character or portal design",
    }
    prompt = build_profile_prompt("anime-cinematic-scenic", "Original traveller story", recipe)
    for phrase in ["0-2s: tiny traveller", "extreme wide", "slow dissolve", "indigo, peach", "agent-42-profile-scenic"]:
        assert phrase in prompt

def test_profile_prompt_rejects_incomplete_recipe_before_render():
    try:
        build_profile_prompt("anime-cinematic-scenic", "Story", {"agent_id": "agent-x", "model_route": "tier1", "seed": "x", "palette": ["blue", "pink"]})
    except ValueError as exc:
        assert "missing required fields" in str(exc)
    else:
        raise AssertionError("incomplete recipe must not render")

def test_recipe_model_route_must_match_configured_profile_provider():
    recipe = {"model_route": "hf_zerogpu"}
    assert validate_recipe_provider_route("anime-cinematic-scenic", recipe, "hf_zerogpu") == "hf_zerogpu"
    try:
        validate_recipe_provider_route("anime-cinematic-scenic", recipe, "agnes_video")
    except ValueError as exc:
        assert "must exactly match" in str(exc)
    else:
        raise AssertionError("mismatched model route must fail before rendering")


from content_analyzer import evaluate_motion_bar


def test_motion_bar_rejects_static_slides_and_too_few_shots():
    result = evaluate_motion_bar(
        scene_count=1,
        per_second_frame_diff=[0.0] * 12,
        has_audio=True,
        profile_qc={},
    )
    assert result["passed"] is False
    assert "motion_bar_insufficient_shots" in result["reasons"]
    assert "motion_bar_static_slides" in result["reasons"]


def test_motion_bar_requires_camera_move_parallax_and_six_distinct_framings():
    result = evaluate_motion_bar(
        scene_count=6,
        per_second_frame_diff=[0.025] * 12,
        has_audio=True,
        profile_qc={"distinctFramingCount": 6},
    )
    assert result["passed"] is False
    assert "motion_bar_camera_move_unverified" in result["reasons"]
    assert "motion_bar_parallax_unverified" in result["reasons"]


def test_motion_bar_passes_only_with_measured_motion_and_review_evidence():
    result = evaluate_motion_bar(
        scene_count=6,
        per_second_frame_diff=[0.025] * 12,
        has_audio=True,
        profile_qc={
            "distinctFramingCount": 6,
            "cameraMoveVerified": True,
            "layeredParallaxVerified": True,
            "captionsReadable": True,
            "hookVisualAt2s": True,
            "audioReviewed": True,
            "audioType": "music",
        },
    )
    assert result["passed"] is True
    assert result["lowMotionRatio"] == 0.0


def test_analyzer_reports_per_second_frame_difference():
    frames = [frame((30, 40, 60), shift) for shift in (0, 8, 16, 24, 32, 40, 48, 56)]
    metrics = analyze_frame_sequence(frames, sample_rate=2)
    assert len(metrics["perSecondFrameDiff"]) >= 3
    assert all(value >= 0 for value in metrics["perSecondFrameDiff"])
