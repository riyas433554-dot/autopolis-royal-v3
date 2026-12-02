"""Profile-specific visual routing and prompt recipes.

This module never claims Tier 3 output from a Tier 1/2 renderer. Unsupported profile/
renderer combinations fail instead of falling back to the generic text-card template.
"""
import json
import os

PROFILES = {
    "anime-cinematic-scenic": {
        "tier": "tier3_finished_or_tier12_animatic",
        "pipeline": "painterly_scenic_video",
        "visual": "Painterly cinematic landscape, vast sky, tiny original traveller, one portal/door, cloud parallax, water reflection, distant original sky-ship, restrained lens flare. 20-30 seconds, music-driven, no dialogue.",
        "camera": "extreme wide establishing, low-angle traveller, portal close-up, reflection insert, slow parallax",
        "avoid": "text-card slideshow, dialogue, copied frame composition, copyrighted characters",
    },
    "epic-creature-scale": {
        "tier": "tier3_finished_or_tier12_animatic",
        "pipeline": "creature_scale_video",
        "visual": "Original enormous sky-whale gliding above a simple pastoral landscape; foreground house and tiny person establish scale; sun rays through fins.",
        "camera": "ground-level low angle, very wide, slow tilt, foreground scale insert",
        "avoid": "static sticker creature, copied creature design, busy fantasy background",
    },
    "cute-anime-cartoon-comedy": {
        "tier": "tier12_code_animated_2d",
        "pipeline": "original_2d_comedy",
        "visual": "Original chibi hero and oversized original villain, expressive silhouette, clear 3-5 joke beats, physical punchline.",
        "camera": "scale wide, punch-in, reaction close-up, punchline hold",
        "avoid": "anime IP, same chibi rig across every draft, over-caption",
    },
    "cartoon-music-education": {
        "tier": "tier12_code_animated_2d_music",
        "pipeline": "2d_lyric_animation",
        "visual": "Original 2D characters physically demonstrate one Hindi vocabulary word; lyric phrases timed to original melody; seamless loop.",
        "camera": "character medium, object close-up, gesture wide",
        "avoid": "unlicensed melody, static lyric cards, unverified pronunciation",
    },
    "anime-school-slice-of-life": {
        "tier": "tier3_finished_or_tier12_animatic",
        "pipeline": "school_story_video",
        "visual": "Original desi school slice-of-life, 4-6 distinct shots, subtle emotional beat and twist, consistent original characters.",
        "camera": "school establish, over-shoulder, hand insert, profile close-up, final wide",
        "avoid": "named anime imitation, inconsistent uniform/face, excessive location description",
    },
    "live-action-cinematic": {
        "tier": "tier3_finished_or_tier12_animatic",
        "pipeline": "character_location_continuity_film",
        "visual": "AI-film workflow: Character Bible and top-down Location Bible first; storyboard 4-6 shots; keep wardrobe/face/location continuity; each shot has its own camera instruction.",
        "camera": "shot-specific wide/medium/close, lens intent, axis continuity, map-grounded angle",
        "avoid": "same camera angle every shot, face/wardrobe drift, claiming animatic is live action",
    },
    "casual-home-video-realism": {
        "tier": "tier3_finished_or_tier12_animatic",
        "pipeline": "casual_handheld_reel",
        "visual": "Desi everyday home moment, natural light, imperfect handheld framing, relatable interruption and natural reaction; label realistic AI.",
        "camera": "handheld, imperfect crop, available light, casual distance",
        "avoid": "glossy commercial lighting, fake claim of real footage, over-produced transitions",
    },
    "desi-remix-comedy": {
        "tier": "tier12_original_2d_comedy",
        "pipeline": "original_desi_cartoon",
        "visual": "Original characters in village/chai/buffalo setting; locally grounded setup and surprising comic reversal.",
        "camera": "village wide, prop insert, reaction close-up, low-angle hero reveal",
        "avoid": "copyrighted/branded superhero names, costumes, logos or silhouettes",
    },
    "game-feel-car-speed-edit": {
        "tier": "tier12_godot_if_verified_else_animatic",
        "pipeline": "game_camera_car_sequence",
        "visual": "Original car and track, pink sunset, drift, speed lines, FOV warp and restrained shake; only call it a Godot Movie Maker render if Godot output is verified.",
        "camera": "low chase, wheel close-up, side tracking, wide drift",
        "avoid": "static car poster, unverified Godot claim, excessive shake",
    },
    "vfx-trick": {
        "tier": "tier12_tracked_comp_if_verified_else_animatic",
        "pipeline": "tracked_portal_vfx",
        "visual": "Portal hand/projection-on-object trick; show clean plate, interaction, reveal, correct occlusion and tracking.",
        "camera": "locked plate, hand close-up, object insert, reaction, clean wide",
        "avoid": "untracked overlay, incorrect occlusion, calling a static sticker VFX",
    },
    "typographic-explainer": {
        "tier": "tier12_kinetic_typography",
        "pipeline": "kinetic_type_source_first",
        "visual": "Bold red/cream kinetic typography, visual metaphor/diagram, sourced claim in first 2 seconds, visible citations and CTA; large readable type, no tiny gray cards.",
        "camera": "kinetic text, diagram, chart, icon/shape, varied composition",
        "avoid": "same text-card template, uncited claims, tiny gray type",
    },
    "talking-head-inserts": {
        "tier": "tier12_consent_based_talking_head",
        "pipeline": "talking_head_insert_edit",
        "visual": "Consented speaker or original avatar; problem hook, concise points, meaningful inserts, readable captions and disclosure where required.",
        "camera": "medium talking head, close reaction, insert, over-shoulder, stable eyeline",
        "avoid": "unauthorized likeness/voice clone, dead-air shot, captions covering face",
    },
}


def get_profile(profile):
    key = str(profile or "").strip().lower()
    value = PROFILES.get(key)
    if not value:
        raise ValueError("Unknown content profile; no generic fallback is allowed")
    return {"slug": key, **value}


def validate_recipe_card(profile, recipe):
    get_profile(profile)
    if not isinstance(recipe, dict):
        raise ValueError("Complete reel recipe card is required before rendering")
    required = ["agent_id", "model_route", "hook", "beats", "shots", "camera", "transitions", "caption_style", "palette", "audio", "pacing", "tools", "do_not_copy"]
    missing = [key for key in required if key not in recipe or recipe[key] is None or recipe[key] == "" or recipe[key] == [] or recipe[key] == {}]
    if missing:
        raise ValueError("Reel recipe card missing required fields: " + ", ".join(missing))
    if not isinstance(recipe["beats"], list) or len(recipe["beats"]) < 3:
        raise ValueError("Reel recipe requires at least 3 beats")
    beat_events = [str(beat if isinstance(beat, str) else (beat.get("event") or beat.get("action") or beat.get("description") or "")).strip() for beat in recipe["beats"]]
    if len(set(value for value in beat_events if value)) < 3:
        raise ValueError("Reel recipe requires 3 distinct beat events")
    if not isinstance(recipe["shots"], list) or len(recipe["shots"]) < 3:
        raise ValueError("Reel recipe requires at least 3 shots")
    shot_types = [json.dumps(shot, sort_keys=True, ensure_ascii=False) if isinstance(shot, dict) else str(shot).strip() for shot in recipe["shots"]]
    if len(set(value for value in shot_types if value)) < 3:
        raise ValueError("Reel recipe requires 3 distinct shot types")
    if not isinstance(recipe["palette"], (list, tuple)) or len(recipe["palette"]) < 2:
        raise ValueError("Reel recipe requires at least 2 palette colors")
    boundaries = recipe["do_not_copy"]
    if not ((isinstance(boundaries, str) and boundaries.strip()) or
            (isinstance(boundaries, (list, tuple)) and boundaries)):
        raise ValueError("Reel recipe requires explicit do_not_copy boundaries")
    return recipe


def _recipe_line(recipe, key, fallback):
    value = recipe.get(key, fallback)
    if isinstance(value, (dict, list, tuple)):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return str(value)


def build_profile_prompt(profile, script, recipe=None):
    cfg = get_profile(profile)
    recipe = validate_recipe_card(profile, recipe)
    seed = str(recipe.get("seed") or "").strip()
    palette = recipe.get("palette")
    palette_text = ", ".join(str(x) for x in palette) if isinstance(palette, (list, tuple)) else str(palette or "derive a fresh profile-specific palette")
    fields = [
        ("ASSIGNED AGENT", "agent_id", "must be a distinct profile-trained agent"),
        ("MODEL ROUTE", "model_route", "explicit per-agent model/tier route; never assume a shared default"),
        ("HOOK (0-2 seconds)", "hook", "create a clear visual hook in the first 2 seconds"),
        ("BEATS", "beats", "profile-specific beat plan with varied durations"),
        ("SHOT LIST", "shots", cfg["camera"]),
        ("CAMERA", "camera", cfg["camera"]),
        ("TRANSITIONS", "transitions", "profile-appropriate, motivated transitions"),
        ("CAPTION STYLE", "caption_style", "large, readable, safe-area captions"),
        ("AUDIO", "audio", "original audio, rights-cleared"),
        ("PACING", "pacing", "vary shot lengths to fit profile and story"),
        ("TOOLS / TIER", "tools", cfg["tier"]),
        ("DO NOT COPY", "do_not_copy", cfg["avoid"]),
    ]
    recipe_lines = "\n".join(label + ": " + _recipe_line(recipe, key, fallback) for label, key, fallback in fields)
    return (
        "CONTENT PROFILE: " + cfg["slug"] + "\n"
        "PIPELINE: " + cfg["pipeline"] + "\n"
        "VISUAL RECIPE: " + cfg["visual"] + "\n"
        "PALETTE: " + palette_text + "\n"
        "ORIGINALITY SEED: " + seed + "\n"
        + recipe_lines + "\n"
        "Generate original visuals and obey the supplied beat/shot plan. Use visibly different shot compositions and shot durations; do not loop a single pose or reuse a generic card template. Technique may be inspired, but never copy reference frames, characters, story or metadata.\n"
        "STORY/NARRATION TO VISUALIZE:\n" + str(script or "").strip()
    )


def profile_provider(profile, env=None):
    env = env or os.environ
    config = get_profile(profile)
    raw = str(env.get("VIDEO_PROFILE_PROVIDER_MAP") or "").strip()
    if not raw:
        raise ValueError("VIDEO_PROFILE_PROVIDER_MAP is required; no global model fallback is allowed")
    try:
        mapping = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValueError("VIDEO_PROFILE_PROVIDER_MAP must be valid JSON") from exc
    provider = str(mapping.get(config["slug"]) or "").strip().lower()
    if not provider:
        raise ValueError("No provider route configured for content profile " + config["slug"])
    return provider


def validate_recipe_provider_route(profile, recipe, provider):
    get_profile(profile)
    if not isinstance(recipe, dict):
        raise ValueError("Reel recipe is required for provider route validation")
    expected = str(recipe.get("model_route") or "").strip().lower()
    actual = str(provider or "").strip().lower()
    if not expected or expected != actual:
        raise ValueError("Recipe model_route must exactly match the configured profile provider")
    return actual


def validate_renderer_profile(profile, render_source):
    config = get_profile(profile)
    if render_source == "motion_graphics" and config["slug"] != "typographic-explainer":
        raise ValueError(
            "Generic motion-graphics text-card renderer is only allowed for typographic-explainer; "
            "this profile needs its own Tier 1/2 renderer or a configured Tier 3 route"
        )
    if render_source == "ai_video_studio" and config["slug"] in {
        "cute-anime-cartoon-comedy", "cartoon-music-education", "desi-remix-comedy",
        "game-feel-car-speed-edit", "vfx-trick", "typographic-explainer", "talking-head-inserts",
    }:
        # The AI Video Studio path is a generic provider and not a profile-specific local pipeline.
        # It may be used only if the profile prompt is explicit; prompt construction is mandatory.
        return config
    return config

NO_DIALOGUE_PROFILES = {
    "anime-cinematic-scenic",
    "epic-creature-scale",
    "game-feel-car-speed-edit",
    "vfx-trick",
}


def profile_audio_mode(profile):
    config = get_profile(profile)
    return "music_only" if config["slug"] in NO_DIALOGUE_PROFILES else "narration"
