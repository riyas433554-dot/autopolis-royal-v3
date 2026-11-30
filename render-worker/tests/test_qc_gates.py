import json

import pytest

import main


def test_compression_rejects_narration_that_ends_well_before_video(monkeypatch):
    called = []
    monkeypatch.setattr(main.subprocess, "run", lambda *args, **kwargs: called.append(args))
    monkeypatch.setattr(main.os.path, "getsize", lambda path: 1)

    with pytest.raises(RuntimeError, match="narration coverage"):
        main._compress_video(
            "source.mp4", "voice.wav", "final.mp4",
            video_duration=45.0, voice_duration=27.83,
        )

    assert called == []


def test_compression_accepts_narration_with_short_outro(monkeypatch, tmp_path):
    monkeypatch.setattr(main.subprocess, "run", lambda *args, **kwargs: None)
    monkeypatch.setattr(main.os.path, "getsize", lambda path: 1)

    main._compress_video(
        "source.mp4", "voice.wav", str(tmp_path / "final.mp4"),
        video_duration=45.0, voice_duration=43.0,
    )


def test_probe_rejects_missing_or_invalid_dimensions(monkeypatch):
    payload = {
        "format": {"duration": "45"},
        "streams": [
            {"codec_type": "video", "width": 0, "height": 1080},
            {"codec_type": "audio"},
        ],
    }

    class Result:
        stdout = json.dumps(payload)

    monkeypatch.setattr(main.subprocess, "run", lambda *args, **kwargs: Result())

    with pytest.raises(RuntimeError, match="dimensions"):
        main._probe("broken.mp4")


def test_compression_rejects_nonpositive_voice_duration(monkeypatch):
    monkeypatch.setattr(main.subprocess, "run", lambda *args, **kwargs: None)

    with pytest.raises(RuntimeError, match="narration duration"):
        main._compress_video(
            "source.mp4", "voice.wav", "final.mp4",
            video_duration=45.0, voice_duration=0,
        )


class CallbackResponse:
    def __init__(self, status_code=200, body=None, text=""):
        self.status_code = status_code
        self.ok = 200 <= status_code < 300
        self._body = body or {}
        self.text = text
    def json(self):
        return self._body


def test_callback_200_with_explicit_failed_status_is_not_success():
    with pytest.raises(RuntimeError, match="explicitly reported failure"):
        main._validate_callback_response(CallbackResponse(200, {"ok": True, "status": "failed"}), "render callback")


def test_callback_200_ready_is_success_for_owner_review():
    body = main._validate_callback_response(CallbackResponse(200, {"ok": True, "status": "ready", "review_required": True}), "render callback")
    assert body["status"] == "ready"


def test_callback_non_2xx_and_invalid_json_fail_closed():
    with pytest.raises(RuntimeError, match="HTTP 502"):
        main._validate_callback_response(CallbackResponse(502, {"ok": False}, "bad gateway"), "callback retry")
    class InvalidJson(CallbackResponse):
        def json(self):
            raise ValueError("invalid")
    with pytest.raises(RuntimeError, match="invalid JSON"):
        main._validate_callback_response(InvalidJson(), "render callback")


def test_script_caption_fallback_writes_timed_srt(tmp_path):
    script = "This is one sentence. This is another sentence."
    target = tmp_path / "fallback.srt"

    result = main._script_captions(script, duration_seconds=4.0, target=str(target))

    assert result == str(target)
    captions = target.read_text(encoding="utf-8")
    assert "This is one sentence." in captions
    assert "This is another sentence." in captions
    assert "00:00:00,000 -->" in captions
    assert "--> 00:00:04,000" in captions


def test_caption_generation_falls_back_when_asr_endpoint_fails(monkeypatch, tmp_path):
    def fail_asr(audio_path, target):
        raise RuntimeError("VoiceStudio ASR failed with HTTP 404")

    monkeypatch.setattr(main, "_transcribe_voice_studio_audio", fail_asr)
    target = tmp_path / "captions.srt"

    path, error, source = main._caption_with_fallback(
        "Autopolis builds reliable creative tools.",
        audio_path="voice.wav",
        target=str(target),
        duration_seconds=3.0,
    )

    assert path == str(target)
    assert "HTTP 404" in error
    assert source == "script_fallback"
    assert "Autopolis builds reliable creative tools." in target.read_text(encoding="utf-8")
