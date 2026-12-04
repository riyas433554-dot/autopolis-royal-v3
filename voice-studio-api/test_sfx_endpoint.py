import importlib.util
import os
import sys
from pathlib import Path

import pytest
from fastapi import HTTPException

from voice_studio_api.sfx_endpoint import generate_sfx_endpoint

APP_PATH = Path(__file__).with_name("app.py")
SPEC = importlib.util.spec_from_file_location("autopolis_voice_studio_sfx_test_app", APP_PATH)
voice_app = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = voice_app
SPEC.loader.exec_module(voice_app)


def test_sfx_route_is_mounted():
    assert any(getattr(route, "path", None) == "/v1/audio/sfx" for route in voice_app.app.routes)


def test_sfx_requires_bearer_token(monkeypatch):
    monkeypatch.setenv("VOICE_STUDIO_API_KEY", "test-secret")
    with pytest.raises(HTTPException) as exc:
        generate_sfx_endpoint("click", authorization=None)
    assert exc.value.status_code == 401


def test_sfx_returns_authenticated_wav(monkeypatch):
    monkeypatch.setenv("VOICE_STUDIO_API_KEY", "test-secret")
    response = generate_sfx_endpoint(
        "click", duration=0.25, sample_rate=16000, volume=0.5,
        authorization="Bearer test-secret",
    )
    assert response.status_code == 200
    assert response.media_type == "audio/wav"
    assert response.headers["X-SFX-Type"] == "click"
    assert response.body.startswith(b"RIFF")
