"""FastAPI endpoint for deterministic procedural SFX generation.

Mount this router on the existing voice-studio-api FastAPI app:

    from voice_studio_api.sfx_endpoint import router as sfx_router
    app.include_router(sfx_router, prefix="/v1/audio")

No external audio libraries, paid APIs, copyrighted samples, or model calls
are used. All synthesis is deterministic stdlib math/wave.
"""

import os

from fastapi import APIRouter, Header, HTTPException, Query
from fastapi.responses import Response

from voice_studio_api.sfx_generator import (
    DEFAULT_DURATION,
    DEFAULT_SAMPLE_RATE,
    DEFAULT_VOLUME,
    SUPPORTED_SFX,
    generate_sfx,
)

router = APIRouter(tags=["audio"])


@router.get(
    "/sfx",
    summary="Generate a deterministic procedural sound effect",
    description=(
        "Generate a short WAV sound effect using only Python stdlib math/wave. "
        "Supported types: click, confirm, error, whoosh, impact, riser, ambient. "
        "Output is 16-bit PCM mono WAV with explicit duration and sample rate."
    ),
    responses={
        200: {
            "content": {"audio/wav": {}},
            "description": "WAV audio file",
        },
        400: {"description": "Invalid input parameters"},
        422: {"description": "Query validation error"},
    },
)
def generate_sfx_endpoint(
    sfx_type: str = Query(
        ...,
        description="Sound effect type",
        pattern="^(click|confirm|error|whoosh|impact|riser|ambient)$",
    ),
    duration: float = Query(
        DEFAULT_DURATION,
        ge=0.05,
        le=30.0,
        description="Duration in seconds (0.05 to 30)",
    ),
    sample_rate: int = Query(
        DEFAULT_SAMPLE_RATE,
        ge=8000,
        le=48000,
        description="Sample rate in Hz (8000 to 48000)",
    ),
    volume: float = Query(
        DEFAULT_VOLUME,
        ge=0.0,
        le=1.0,
        description="Output gain (0.0 to 1.0)",
    ),
    authorization: str | None = Header(default=None),
):
    expected = os.getenv("VOICE_STUDIO_API_KEY", "").strip()
    if not expected:
        raise HTTPException(status_code=503, detail="Voice Studio API key is not configured")
    if authorization != "Bearer " + expected:
        raise HTTPException(status_code=401, detail="Voice Studio bearer token required")
    try:
        wav_bytes = generate_sfx(
            sfx_type=sfx_type,
            duration=duration,
            sample_rate=sample_rate,
            volume=volume,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    return Response(
        content=wav_bytes,
        media_type="audio/wav",
        headers={
            "X-SFX-Type": sfx_type,
            "X-SFX-Duration-Seconds": str(duration),
            "X-SFX-Sample-Rate": str(sample_rate),
            "X-SFX-Volume": str(volume),
            "Cache-Control": "public, max-age=86400",
        },
    )
