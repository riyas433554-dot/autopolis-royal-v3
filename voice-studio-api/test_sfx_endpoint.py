import io
import wave

from fastapi.testclient import TestClient

from app import app


def test_sfx_requires_bearer_token(monkeypatch):
    monkeypatch.setenv("VOICE_STUDIO_API_KEY", "test-secret")
    response = TestClient(app).get("/v1/audio/sfx?sfx_type=click")
    assert response.status_code == 401


def test_sfx_returns_authenticated_wav(monkeypatch):
    monkeypatch.setenv("VOICE_STUDIO_API_KEY", "test-secret")
    response = TestClient(app).get(
        "/v1/audio/sfx?sfx_type=click&duration=0.25&sample_rate=16000",
        headers={"authorization": "Bearer test-secret"},
    )
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("audio/wav")
    assert response.headers["x-sfx-type"] == "click"
    with wave.open(io.BytesIO(response.content), "rb") as audio:
        assert audio.getframerate() == 16000
        assert audio.getnchannels() == 1
        assert audio.getnframes() == 4000
