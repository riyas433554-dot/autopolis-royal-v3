import os
import pytest
from pydantic import ValidationError
from fastapi.testclient import TestClient
from pathlib import Path

import main


def test_audio_preview_request_rejects_blank_script():
    with pytest.raises(ValidationError):
        main.AudioPreviewRequest(task_id=1, script=" ")


def test_audio_preview_endpoint_requires_renderer_token(monkeypatch):
    monkeypatch.setenv("VIDEO_RENDERER_TOKEN", "worker-secret")
    response = TestClient(main.app).post(
        "/v1/audio/previews",
        json={"task_id": 4, "script": "A short voice preview."},
    )
    assert response.status_code == 401


def test_audio_preview_endpoint_generates_voice_studio_wav_and_returns_signed_url(monkeypatch):
    monkeypatch.setenv("VIDEO_RENDERER_TOKEN", "worker-secret")
    calls = []
    def fake_generate(script, target, voice_override=None):
        calls.append((script, voice_override))
        Path(target).write_bytes(b"RIFFfake-wav")
    def fake_upload(path, task_id, job_id):
        assert Path(path).read_bytes() == b"RIFFfake-wav"
        assert task_id == 4
        assert job_id.startswith("audio-")
        return "https://project.supabase.co/storage/v1/object/sign/previews/task-4/audio.wav?token=signed"
    monkeypatch.setattr(main, "_generate_voice_studio_audio", fake_generate)
    monkeypatch.setattr(main, "_upload_audio_preview_to_autopolis_storage", fake_upload)
    response = TestClient(main.app).post(
        "/v1/audio/previews",
        headers={"authorization": "Bearer worker-secret"},
        json={"task_id": 4, "script": "A short voice preview.", "voice": "Bella"},
    )
    assert response.status_code == 200
    assert response.json()["preview_kind"] == "audio"
    assert response.json()["audio_url"].startswith("https://project.supabase.co/")
    assert calls == [("A short voice preview.", "Bella")]



def test_authorization_requires_exact_bearer_token(monkeypatch):
    monkeypatch.setenv("VIDEO_RENDERER_TOKEN", "worker-secret")
    assert main.authorized("Bearer worker-secret")
    assert not main.authorized("worker-secret")
    assert not main.authorized("Bearer wrong")


def test_callback_url_requires_https_except_localhost():
    assert main.check_callback_url("https://autopolis.example/api/video-render-callback")
    assert main.check_callback_url("http://127.0.0.1:3000/callback")
    with pytest.raises(ValueError, match="HTTPS"):
        main.check_callback_url("http://public.example/callback")
    with pytest.raises(ValueError, match="credentials"):
        main.check_callback_url("https://user:pass@autopolis.example/callback")


def test_render_request_rejects_empty_script_and_bad_type():
    with pytest.raises(ValidationError):
        main.RenderJobRequest(
            task_id=1, title="Short", deliverable_type="reel",
            script=" ", callback_url="https://autopolis.example/callback",
        )
    with pytest.raises(ValidationError):
        main.RenderJobRequest(
            task_id=1, title="Short", deliverable_type="blog",
            script="script", callback_url="https://autopolis.example/callback",
        )


def test_idempotency_returns_same_job_and_requeues_failed(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "DB_PATH", str(tmp_path / "worker.sqlite"))
    main.init_db()
    payload = {"task_id": 17, "title": "Test", "script": "A script"}
    first_id, first_status = main.enqueue_job("autopolis-task-17", payload)
    second_id, second_status = main.enqueue_job("autopolis-task-17", payload)
    assert first_id == second_id
    assert first_status == second_status == "queued"

    import sqlite3
    with sqlite3.connect(main.DB_PATH) as db:
        db.execute("update jobs set status='failed' where job_id=?", (first_id,))
    retry_id, retry_status = main.enqueue_job("autopolis-task-17", payload)
    assert retry_id == first_id
    assert retry_status == "queued"


def test_voice_studio_text_chunks_are_bounded():
    text = "sentence. " * 800
    chunks = main._split_tts_text(text, limit=120)
    assert chunks
    assert all(len(chunk) <= 120 for chunk in chunks)
    assert " ".join(chunks).split() == text.split()


def test_voice_studio_tts_uses_local_openai_compatible_endpoint(monkeypatch, tmp_path):
    calls = []
    class FakeResponse:
        ok = True
        content = b"RIFFfake-wav"
        headers = {"content-type": "audio/wav"}
    def fake_post(url, **kwargs):
        calls.append((url, kwargs))
        return FakeResponse()
    monkeypatch.setattr(main.requests, "post", fake_post)
    monkeypatch.setenv("VOICE_STUDIO_URL", "http://127.0.0.1:3900")
    monkeypatch.setenv("VOICE_STUDIO_MODEL", "test-engine")
    monkeypatch.setenv("VOICE_STUDIO_VOICE", "test-voice")
    target = str(tmp_path / "voice.wav")
    main._generate_voice_studio_audio("A short narration.", target)
    assert calls[0][0] == "http://127.0.0.1:3900/v1/audio/speech"
    assert calls[0][1]["json"]["model"] == "test-engine"
    assert calls[0][1]["json"]["voice"] == "test-voice"
    assert calls[0][1]["json"]["response_format"] == "wav"
    assert open(target, "rb").read() == b"RIFFfake-wav"



def test_voice_studio_model_must_be_explicit(monkeypatch, tmp_path):
    monkeypatch.delenv("VOICE_STUDIO_MODEL", raising=False)
    with pytest.raises(RuntimeError, match="Set VOICE_STUDIO_MODEL"):
        main._generate_voice_studio_audio("script", str(tmp_path / "voice.wav"))


def test_compression_uses_longer_of_video_and_voice_tracks(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(main.subprocess, "run", lambda args, **kwargs: calls.append(args))
    monkeypatch.setattr(main.os.path, "getsize", lambda path: 1)
    main._compress_video("video.mp4", "voice.wav", str(tmp_path / "final.mp4"), 10.0, 12.0)
    args = calls[0]
    assert "-map" in args and "0:v:0" in args and "1:a:0" in args
    assert "tpad=stop_mode=clone:stop_duration=2.000" in args



def test_completed_render_retries_callback_without_rerender(monkeypatch, tmp_path):
    import json
    import sqlite3
    monkeypatch.setattr(main, "DB_PATH", str(tmp_path / "worker.sqlite"))
    monkeypatch.setenv("VIDEO_RENDERER_CALLBACK_TOKEN", "callback-secret")
    main.init_db()
    payload = {
        "task_id": 21,
        "callback_url": "https://autopolis.example/api/video-render-callback",
    }
    result = {"video_url": "https://storage.example/video.mp4", "qc_report": {"size_bytes": 1234}}
    with sqlite3.connect(main.DB_PATH) as db:
        db.execute(
            "insert into jobs(job_id,idempotency_key,task_id,payload,status,result,created_at,updated_at) values(?,?,?,?,?,?,?,?)",
            ("render-21", "autopolis-task-21", 21, json.dumps(payload), "done", json.dumps(result), 1, 1),
        )
    calls = []
    class FakeResponse:
        ok = True
        content = b'{"status":"published"}'
        def json(self):
            return {"status": "published"}
    monkeypatch.setattr(main.requests, "post", lambda url, **kwargs: (calls.append((url, kwargs)) or FakeResponse()))
    response = main.retry_callback_for_job("render-21")
    assert response["status"] == "published"
    assert calls[0][0] == payload["callback_url"]
    assert calls[0][1]["headers"]["authorization"] == "Bearer callback-secret"
    assert calls[0][1]["json"]["qc_passed"] is True


def test_zero_gpu_scene_prompts_split_script():
    prompts = main._scene_prompts("Scene one. More detail.\nScene two! Final line", limit=3)
    assert prompts
    assert " ".join(prompts).split() == "Scene one. More detail. Scene two! Final line".split()


def test_zero_gpu_provider_calls_public_space_and_makes_portrait_clips(monkeypatch, tmp_path):
    calls = []
    clip = tmp_path / "remote-clip.mp4"
    clip.write_bytes(b"test-video")
    class FakeJob:
        def result(self, timeout=None):
            calls.append({"timeout": timeout})
            return (str(clip), 123)
    class FakeClient:
        def __init__(self, space, hf_token=None, verbose=False):
            calls.append({"space": space, "token": hf_token})
        def submit(self, image, prompt, ratio, duration, api_name):
            calls.append({"image": image, "prompt": prompt, "ratio": ratio, "duration": duration, "api_name": api_name})
            return FakeJob()
    def fake_run(args, **kwargs):
        if args[-1].endswith(".mp4"):
            open(args[-1], "wb").write(b"fake-output")
        return type("Completed", (), {"stdout": "", "stderr": ""})()
    monkeypatch.setattr(main, "Client", FakeClient)
    monkeypatch.setattr(main.subprocess, "run", fake_run)
    monkeypatch.setenv("HF_ZEROGPU_SPACE", "test/space")
    monkeypatch.setenv("HF_ZEROGPU_CLIP_SECONDS", "3")
    monkeypatch.setenv("HF_ZEROGPU_TIMEOUT_SECONDS", "30")
    output = main._render_with_hf_zerogpu("A hero walks. A city glows.", "Test", "reel", str(tmp_path))
    assert output.endswith("zerogpu-visuals.mp4")
    assert calls[0]["space"] == "test/space"
    assert calls[1]["ratio"] == "480x832"
    assert calls[1]["duration"] == 3
    assert calls[1]["api_name"] == "/generate_video"
    assert calls[2]["timeout"] == 30


def test_autopolis_signed_upload_flow_avoids_worker_supabase_service_key(monkeypatch, tmp_path):
    calls = []
    media_path = tmp_path / "final.mp4"
    media_path.write_bytes(b"final-mp4")
    class FakeResponse:
        ok = True
        status_code = 200
        text = ""
        def __init__(self, payload=None):
            self.payload = payload or {}
        def json(self):
            return self.payload
    def fake_post(url, **kwargs):
        calls.append(("post", url, kwargs))
        if kwargs["json"]["action"] == "upload_url":
            return FakeResponse({"signed_url": "https://project.supabase.co/storage/v1/object/upload/sign/bucket/path?token=upload"})
        return FakeResponse({"video_url": "https://project.supabase.co/storage/v1/object/sign/bucket/path?token=download"})
    def fake_put(url, **kwargs):
        calls.append(("put", url, kwargs))
        assert kwargs["data"].read() == b"final-mp4"
        return FakeResponse()
    monkeypatch.setattr(main.requests, "post", fake_post)
    monkeypatch.setattr(main.requests, "put", fake_put)
    monkeypatch.setenv("AUTOPOLIS_PUBLIC_URL", "https://autopolis.example")
    monkeypatch.setenv("VIDEO_RENDERER_TOKEN", "renderer-secret")
    monkeypatch.delenv("SUPABASE_SERVICE_ROLE_KEY", raising=False)
    result = main._upload_to_autopolis_storage(str(media_path), 42, "job-42")
    assert result.startswith("https://project.supabase.co/")
    assert len(calls) == 3
    assert calls[0][2]["headers"]["authorization"] == "Bearer renderer-secret"
    assert calls[1][0] == "put" and calls[1][1].startswith("https://project.supabase.co/")


def test_voice_studio_phone_caption_srt_has_sequential_indices_and_timing():
    srt = main._phone_text_to_srt("First sentence. Second sentence!", 25.0, 5.0, start_index=4)
    assert srt.startswith("4\n")
    assert "\n\n5\n" in srt
    assert "00:00:25,000 -->" in srt
    assert "00:00:30,000" in srt


def test_voice_studio_phone_tts_uses_selected_phone_model_when_model_id_omitted(monkeypatch, tmp_path):
    calls = []
    class FakeResponse:
        ok = True
        content = b"RIFFphone-wav"
        headers = {"content-type": "audio/wav"}
    monkeypatch.setattr(main.requests, "post", lambda url, **kwargs: (calls.append(kwargs) or FakeResponse()))
    monkeypatch.setenv("VOICE_STUDIO_URL", "https://phone-api.example")
    monkeypatch.setenv("VOICE_STUDIO_ASR_MODE", "phone")
    monkeypatch.delenv("VOICE_STUDIO_MODEL", raising=False)
    target = str(tmp_path / "phone.wav")
    main._generate_voice_studio_audio("Phone narration.", target)
    assert "model" not in calls[0]["json"]
    assert calls[0]["json"]["input"] == "Phone narration."



def test_kokoro_hf_fallback_downloads_audio_and_normalizes(monkeypatch, tmp_path):
    remote_audio = tmp_path / "space-output.wav"
    remote_audio.write_bytes(b"source-audio")
    calls = []
    class FakeClient:
        def __init__(self, space, token=None, verbose=False):
            calls.append(("client", space, token))
        def predict(self, text, speed, voice, api_name):
            calls.append(("predict", text, speed, voice, api_name))
            return str(remote_audio)
    def fake_run(args, **kwargs):
        calls.append(("ffmpeg", args))
        with open(args[-1], "wb") as output:
            output.write(b"normalized-wav")
        return type("Completed", (), {"stdout": "", "stderr": ""})()
    monkeypatch.setattr(main, "Client", FakeClient)
    monkeypatch.setattr(main.subprocess, "run", fake_run)
    monkeypatch.setenv("KOKORO_HF_SPACE", "test/Kokoro")
    monkeypatch.setenv("KOKORO_HF_VOICE", "af_heart")
    target = str(tmp_path / "narration.wav")
    main._generate_kokoro_hf_audio("Hello fallback", target)
    assert calls[0] == ("client", "test/Kokoro", None)
    assert calls[1] == ("predict", "Hello fallback", 1.0, "af_heart", "/generate_speech")
    assert open(target, "rb").read() == b"normalized-wav"


def test_render_request_preserves_private_test_flag():
    request = main.RenderJobRequest(
        task_id=12, title="Private QC", deliverable_type="video",
        script="Private test narration", private_test=True,
        callback_url="https://autopolis.example/callback",
    )
    assert request.private_test is True


def test_motion_graphics_renders_local_animated_scene_clips(monkeypatch, tmp_path):
    from pathlib import Path

    calls = []

    def fake_run(args, **kwargs):
        calls.append(args)
        output = Path(args[-1])
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(b"fake-mp4")
        return type("Result", (), {"stdout": "", "stderr": ""})()

    monkeypatch.setattr(main.subprocess, "run", fake_run)
    script = " ".join(["Autopolis creates vivid interactive worlds with moving lights and dynamic scenes."] * 12)
    source = main._render_with_motion_graphics(script, "Autopolis test", "reel", "720p", str(tmp_path))

    assert Path(source).is_file()
    assert len(calls) >= 2  # scene render(s) plus concat
    render_commands = [args for args in calls if "drawtext" in " ".join(args)]
    assert render_commands
    filter_text = " ".join(render_commands[0])
    assert "drawbox" in filter_text
    assert "s=720x1280" in filter_text
    assert "d=9.000" in filter_text


def test_motion_graphics_produces_real_45_second_mp4_with_ffmpeg(monkeypatch, tmp_path):
    import shutil

    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        pytest.skip("FFmpeg/ffprobe are required for the real local render test")
    monkeypatch.setenv("MOTION_GRAPHICS_SCENE_WORDS", "100")
    script = " ".join(["Autopolis is a futuristic creative city with luminous streets, evolving game worlds, and teams turning ideas into interactive experiences."] * 3)
    source = main._render_with_motion_graphics(script, "Autopolis real render test", "reel", "source", str(tmp_path))
    qc = main._probe(source, require_audio=False)

    assert os.path.isfile(source)
    assert qc["width"] == 720
    assert qc["height"] == 1280
    assert 44.5 <= qc["duration_seconds"] <= 45.5



def test_voice_studio_sends_bearer_header_when_key_is_empty(monkeypatch, tmp_path):
    monkeypatch.setenv("VOICE_STUDIO_URL", "http://voice-studio.test")
    monkeypatch.setenv("VOICE_STUDIO_MODEL", "piper-1.8.0")
    monkeypatch.delenv("VOICE_STUDIO_API_KEY", raising=False)
    calls = []

    class FakeResponse:
        ok = True
        content = b"fake-wav"
        headers = {"content-type": "audio/wav"}

    def fake_post(url, **kwargs):
        calls.append((url, kwargs))
        return FakeResponse()

    monkeypatch.setattr(main.requests, "post", fake_post)
    target = str(tmp_path / "voice.wav")
    main._generate_voice_studio_audio("A short narration.", target)

    assert calls[0][0] == "http://voice-studio.test/v1/audio/speech"
    assert calls[0][1]["headers"]["authorization"] == "Bearer "
    assert os.path.isfile(target)


def test_script_caption_fallback_covers_full_narration_duration():
    script = "Welcome to Autopolis.\\nGame worlds come alive.\\nRender every frame."
    srt = main._script_to_srt(script, 6.0)

    assert "Welcome to Autopolis." in srt
    assert "Game worlds come alive." in srt
    assert "Render every frame." in srt
    assert "00:00:00,000 -->" in srt
    assert "00:00:06,000" in srt


def test_init_db_requeues_orphaned_running_jobs(monkeypatch, tmp_path):
    import sqlite3

    monkeypatch.setattr(main, "DB_PATH", str(tmp_path / "worker.sqlite"))
    main.init_db()
    payload = {"task_id": 29, "title": "Recovery test", "script": "Narration"}
    job_id, status = main.enqueue_job("autopolis-task-29", payload)
    assert status == "queued"

    with sqlite3.connect(main.DB_PATH) as db:
        db.execute("update jobs set status='running' where job_id=?", (job_id,))

    main.init_db()
    recovered = main.get_job(job_id)
    assert recovered["status"] == "queued"


def test_ffmpeg_concat_list_uses_single_quoted_paths(tmp_path):
    paths = [str(tmp_path / "voice chunk one.wav"), str(tmp_path / "voice chunk two.wav")]
    listing = tmp_path / "audio-list.txt"

    main._write_ffmpeg_concat_list(paths, str(listing))

    assert listing.read_text(encoding="utf-8") == "".join(f"file '{path}'\n" for path in paths)


def test_hf_kokoro_fallback_is_disabled_by_default(monkeypatch):
    monkeypatch.delenv("ENABLE_HF_TTS_FALLBACK", raising=False)
    assert not main._hf_tts_fallback_enabled()

    monkeypatch.setenv("ENABLE_HF_TTS_FALLBACK", "true")
    assert main._hf_tts_fallback_enabled()


def test_render_request_accepts_only_public_https_reference_video():
    request = main.RenderJobRequest(
        task_id=24, title="Autopolis launch", deliverable_type="video",
        script="Narration", callback_url="https://autopolis.example/callback",
        reference_url="https://cdn.example/reference.mp4",
    )
    assert str(request.reference_url) == "https://cdn.example/reference.mp4"
    with pytest.raises(ValidationError, match="reference_url"):
        main.RenderJobRequest(
            task_id=24, title="Autopolis launch", deliverable_type="video",
            script="Narration", callback_url="https://autopolis.example/callback",
            reference_url="http://127.0.0.1/private.mp4",
        )


def test_reference_video_download_extracts_evenly_spaced_frames(monkeypatch, tmp_path):
    class FakeResponse:
        status_code = 200
        ok = True
        headers = {"content-type": "video/mp4"}
        def iter_content(self, chunk_size):
            assert chunk_size == 1024 * 1024
            yield b"reference-video"
        def close(self):
            pass

    calls = []
    monkeypatch.setattr(main.socket, "getaddrinfo", lambda *args, **kwargs: [
        (None, None, None, None, ("93.184.216.34", 443)),
    ])
    monkeypatch.setattr(main.requests, "get", lambda url, **kwargs: (calls.append((url, kwargs)) or FakeResponse()))
    monkeypatch.setattr(main, "_probe", lambda path, require_audio=False: {"duration_seconds": 12.0})
    def fake_run(args, **kwargs):
        open(args[-1], "wb").write(b"png")
    monkeypatch.setattr(main.subprocess, "run", fake_run)

    frames = main._download_reference_frames("https://cdn.example/ref.mp4", str(tmp_path), 3)
    assert len(frames) == 3
    assert all(open(frame, "rb").read() == b"png" for frame in frames)
    assert calls[0][1]["allow_redirects"] is False


def test_reference_video_rejects_private_dns_before_download(monkeypatch, tmp_path):
    monkeypatch.setattr(main.socket, "getaddrinfo", lambda *args, **kwargs: [
        (None, None, None, None, ("10.0.0.2", 443)),
    ])
    monkeypatch.setattr(main.requests, "get", lambda *args, **kwargs: pytest.fail("must not download private address"))
    with pytest.raises(RuntimeError, match="non-public IP"):
        main._download_reference_frames("https://private.example/ref.mp4", str(tmp_path), 1)
