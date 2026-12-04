import os

import pytest
from fastapi import HTTPException

from app import app
from voice_studio_api.sfx_endpoint import generate_sfx_endpoint


def test_sfx_route_is_mounted():
    assert any(getattr(route, "path", None) == "/v1/audio/sfx" for route in app.routes)


def test_sfx_requires_bearer_token(monkeypatch):
    monkeypatch.setenv("VOICE_STUDIO_API_KEY", "test-secret")
    with pytest.raises(HTTPException) as exc:
        generate_sfx_endpoint("click", authorization=None)
    assert exc.value.status_code == 401


def test_sfx_returns_authenticated_wav(monkeypatch):
    monkeypatch.setenv("VOICE_STUDIO_API_KEY", "test-secret")
    response = generate_sfx_endpoint(
        "click", duration=0.25, sample_rate=16000, authorization="Bearer test-secret"
    )
    assert response.status_code == 200
    assert response.media_type == "audio/wav"
    assert response.headers["X-SFX-Type"] == "click"
    assert response.body.startswith(b"RIFF")
