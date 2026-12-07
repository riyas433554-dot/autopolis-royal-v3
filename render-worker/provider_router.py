"""Single source of truth for render-provider selection.

Pure routing logic: environment/config parsing belongs at the caller boundary.
"""
from __future__ import annotations

SUPPORTED_RESOLUTIONS = {"source", "720p", "1080p", "1440p"}
SUPPORTED_PROVIDERS = {"hf_zerogpu", "ai_video_studio", "ltx_zerogpu", "agnes_video", "motion_graphics", "blender", "ffmpeg_editor", "auto"}


def resolve_render_provider(
    configured_provider: str,
    resolution: str,
    *,
    ltx_enabled: bool = False,
    agnes_enabled: bool = False,
    agnes_api_key_present: bool = False,
) -> str:
    """Resolve configured provider + profile to the concrete render backend."""
    provider = str(configured_provider or "").strip().lower()
    profile = str(resolution or "").strip().lower()

    if profile not in SUPPORTED_RESOLUTIONS:
        raise ValueError(f"Unsupported resolution profile: {profile}")
    if provider not in SUPPORTED_PROVIDERS:
        raise ValueError(
            "VIDEO_RENDER_PROVIDER must be hf_zerogpu, ai_video_studio, "
            "ltx_zerogpu, agnes_video, motion_graphics, blender, ffmpeg_editor, or auto"
        )

    if provider == "auto":
        if profile == "source":
            provider = "hf_zerogpu"
        elif profile == "720p":
            if not agnes_api_key_present:
                raise ValueError("AGNES_API_KEY is required for automatic 720p video rendering")
            if not agnes_enabled:
                raise ValueError(
                    "AGNES_VIDEO_ENABLED must be true to opt in to hosted Agnes video processing"
                )
            provider = "agnes_video"
        elif ltx_enabled:
            provider = "ltx_zerogpu"
        else:
            raise ValueError(
                "Auto provider has no verified 1080p/1440p backend; configure AI Video Studio "
                "or enable a reviewed LTX provider"
            )

    if provider in {"motion_graphics", "blender", "ffmpeg_editor"}:
        return provider

    if provider == "ltx_zerogpu":
        if not ltx_enabled:
            raise ValueError("LTX ZeroGPU is disabled; enable it only after license and quota review")
        return "ltx_zerogpu"

    if provider == "agnes_video":
        if profile in {"1080p", "1440p"}:
            raise ValueError(
                "Agnes Video Flash only supports 720p; 1080p/1440p require a paid "
                "or separately verified provider"
            )
        if not agnes_api_key_present:
            raise ValueError("AGNES_API_KEY is required for the Agnes Video provider")
        if not agnes_enabled:
            raise ValueError(
                "AGNES_VIDEO_ENABLED must be true to opt in to hosted Agnes video processing"
            )
        return "agnes_video"

    if profile != "source" and provider != "ai_video_studio":
        if not ltx_enabled:
            raise ValueError(
                "LTX ZeroGPU is disabled; high-resolution rendering is unavailable "
                "until license and quota review"
            )
        return "ltx_zerogpu"

    return provider
