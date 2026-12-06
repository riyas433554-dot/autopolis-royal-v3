import pytest

from provider_router import resolve_render_provider


def resolve(provider, resolution, *, ltx=False, agnes=False, key=False):
    return resolve_render_provider(
        provider,
        resolution,
        ltx_enabled=ltx,
        agnes_enabled=agnes,
        agnes_api_key_present=key,
    )


def test_auto_source_preserves_existing_hf_provider():
    assert resolve("auto", "source", ltx=True) == "hf_zerogpu"


def test_auto_720p_requires_agnes_key_and_explicit_opt_in():
    assert resolve("auto", "720p", agnes=True, key=True) == "agnes_video"
    with pytest.raises(ValueError, match="AGNES_API_KEY"):
        resolve("auto", "720p", agnes=True, key=False)
    with pytest.raises(ValueError, match="AGNES_VIDEO_ENABLED"):
        resolve("auto", "720p", agnes=False, key=True)


@pytest.mark.parametrize("resolution", ["1080p", "1440p"])
def test_auto_high_resolution_requires_reviewed_ltx_provider(resolution):
    assert resolve("auto", resolution, ltx=True) == "ltx_zerogpu"
    with pytest.raises(ValueError, match="no verified"):
        resolve("auto", resolution, ltx=False)


@pytest.mark.parametrize("resolution", ["720p", "1080p", "1440p"])
def test_hf_high_resolution_routes_to_ltx_only_when_enabled(resolution):
    assert resolve("hf_zerogpu", resolution, ltx=True) == "ltx_zerogpu"
    with pytest.raises(ValueError, match="high-resolution rendering is unavailable"):
        resolve("hf_zerogpu", resolution, ltx=False)


def test_ai_video_studio_remains_selected_for_named_profiles():
    for resolution in ("source", "720p", "1080p", "1440p"):
        assert resolve("ai_video_studio", resolution) == "ai_video_studio"


def test_agnes_rejects_paid_profiles_and_requires_opt_in():
    assert resolve("agnes_video", "720p", agnes=True, key=True) == "agnes_video"
    with pytest.raises(ValueError, match="only supports 720p"):
        resolve("agnes_video", "1080p", agnes=True, key=True)
    with pytest.raises(ValueError, match="AGNES_API_KEY"):
        resolve("agnes_video", "720p", agnes=True, key=False)
    with pytest.raises(ValueError, match="AGNES_VIDEO_ENABLED"):
        resolve("agnes_video", "720p", agnes=False, key=True)


def test_unknown_provider_and_resolution_fail_before_render():
    with pytest.raises(ValueError, match="VIDEO_RENDER_PROVIDER"):
        resolve("unknown-provider", "source")
    with pytest.raises(ValueError, match="Unsupported resolution"):
        resolve("hf_zerogpu", "4k")


def test_motion_graphics_provider_is_available_without_external_credentials():
    for resolution in ("source", "720p", "1080p", "1440p"):
        assert resolve("motion_graphics", resolution) == "motion_graphics"


def test_local_blender_and_ffmpeg_editor_providers_are_registered():
    assert resolve_render_provider("blender", "1080p") == "blender"
    assert resolve_render_provider("ffmpeg_editor", "1080p") == "ffmpeg_editor"
