import time

import main


def test_private_test_render_is_pinned_to_motion_graphics(monkeypatch):
    monkeypatch.setenv("VIDEO_RENDER_PROVIDER", "hf_zerogpu")
    assert main._render_provider_for_payload({"private_test": True}) == "motion_graphics"


def test_private_test_cannot_override_to_hf_provider():
    import pytest
    with pytest.raises(RuntimeError, match="restricted to motion_graphics"):
        main._render_provider_for_payload({"private_test": True, "render_provider": "hf_zerogpu"})


def test_voice_studio_tts_retries_transient_502(monkeypatch, tmp_path):
    monkeypatch.setenv("VOICE_STUDIO_URL", "https://voice.example")
    monkeypatch.setenv("VOICE_STUDIO_API_KEY", "test-token")
    monkeypatch.setenv("VOICE_STUDIO_MODEL", "piper-model")
    monkeypatch.setattr(time, "sleep", lambda _delay: None)

    class FakeResponse:
        def __init__(self, status_code, content=b"", content_type="audio/wav"):
            self.status_code = status_code
            self.content = content
            self.headers = {"content-type": content_type}
            self.ok = 200 <= status_code < 300
            self.text = "temporary upstream failure"

    responses = [FakeResponse(502), FakeResponse(200, b"wav-data")]
    calls = []

    def fake_post(url, **kwargs):
        calls.append((url, kwargs))
        return responses.pop(0)

    monkeypatch.setattr(main.requests, "post", fake_post)
    target = tmp_path / "voice.wav"

    main._generate_voice_studio_audio("Hello Autopolis.", str(target))

    assert target.read_bytes() == b"wav-data"
    assert len(calls) == 2
    assert calls[0][0] == "https://voice.example/v1/audio/speech"
