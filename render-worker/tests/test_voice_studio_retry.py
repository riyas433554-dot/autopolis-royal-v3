import pytest

import main


class FakeResponse:
    def __init__(self, status_code, content=b"", content_type="audio/wav", text=""):
        self.status_code = status_code
        self.ok = 200 <= status_code < 400
        self.content = content
        self.headers = {"content-type": content_type}
        self.text = text


def test_voice_studio_tts_retries_transient_gateway_error(monkeypatch, tmp_path):
    monkeypatch.setenv("VOICE_STUDIO_URL", "https://voice.example")
    monkeypatch.setenv("VOICE_STUDIO_API_KEY", "worker-secret")
    monkeypatch.setenv("VOICE_STUDIO_MODEL", "piper")
    responses = [
        FakeResponse(502, text="Bad Gateway", content_type="text/html"),
        FakeResponse(200, content=b"RIFFfake-wav"),
    ]
    calls = []
    delays = []

    def fake_post(url, **kwargs):
        calls.append((url, kwargs))
        return responses.pop(0)

    monkeypatch.setattr(main.requests, "post", fake_post)
    monkeypatch.setattr(main.time, "sleep", delays.append)

    target = tmp_path / "voice.wav"
    main._generate_voice_studio_audio("Hello Autopolis.", str(target))

    assert target.read_bytes() == b"RIFFfake-wav"
    assert len(calls) == 2
    assert delays == [5]


def test_voice_studio_tts_does_not_retry_non_transient_client_error(monkeypatch, tmp_path):
    monkeypatch.setenv("VOICE_STUDIO_URL", "https://voice.example")
    monkeypatch.setenv("VOICE_STUDIO_API_KEY", "worker-secret")
    monkeypatch.setenv("VOICE_STUDIO_MODEL", "piper")
    calls = []
    delays = []

    def fake_post(url, **kwargs):
        calls.append(url)
        return FakeResponse(400, text="Invalid request", content_type="text/html")

    monkeypatch.setattr(main.requests, "post", fake_post)
    monkeypatch.setattr(main.time, "sleep", delays.append)

    with pytest.raises(RuntimeError, match="HTTP 400"):
        main._generate_voice_studio_audio("Hello Autopolis.", str(tmp_path / "voice.wav"))

    assert len(calls) == 1
    assert delays == []


def test_voice_studio_tts_caps_transient_retries(monkeypatch, tmp_path):
    monkeypatch.setenv("VOICE_STUDIO_URL", "https://voice.example")
    monkeypatch.setenv("VOICE_STUDIO_API_KEY", "worker-secret")
    monkeypatch.setenv("VOICE_STUDIO_MODEL", "piper")
    calls = []
    delays = []

    def fake_post(url, **kwargs):
        calls.append(url)
        return FakeResponse(502, text="Bad Gateway", content_type="text/html")

    monkeypatch.setattr(main.requests, "post", fake_post)
    monkeypatch.setattr(main.time, "sleep", delays.append)

    with pytest.raises(RuntimeError, match="HTTP 502"):
        main._generate_voice_studio_audio("Hello Autopolis.", str(tmp_path / "voice.wav"))

    assert len(calls) == 5
    assert delays == [5, 10, 20, 30]
