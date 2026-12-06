import json
from pathlib import Path

import pytest

import video_adapters as adapters


def test_blender_adapter_reuses_piper_video_task_and_reads_real_receipt(monkeypatch, tmp_path):
    calls = []
    def fake_run(command, **kwargs):
        calls.append(command)
        if command[0] == "ffprobe":
            return type("Completed", (), {"returncode": 0, "stdout": json.dumps({"format":{"duration":"10.0"}, "streams":[{"codec_type":"video","codec_name":"h264","width":1920,"height":1080},{"codec_type":"audio","codec_name":"aac"}]}), "stderr": ""})()
        output = Path(command[command.index("--output") + 1])
        output.mkdir(parents=True, exist_ok=True)
        video = output / "video-company-shot-10s-1080p.mp4"
        video.write_bytes(b"mp4-data")
        (output / "narration.wav").write_bytes(b"wav-data")
        (output / "video-receipt.json").write_text(json.dumps({
            "status": "passed", "video": str(video), "video_bytes": 8,
            "resolution": "1920x1080", "duration_seconds": 10.0, "narration_wav": str(output / "narration.wav"),
        }))
        return type("Completed", (), {"returncode": 0, "stdout": "rendered", "stderr": ""})()
    monkeypatch.setattr(adapters.subprocess, "run", fake_run)
    monkeypatch.setenv("BLENDER_BIN", "/usr/bin/blender")
    monkeypatch.setenv("PIPER_BIN", "/usr/bin/piper")
    model = tmp_path / "voice.onnx"; model.write_bytes(b"model")
    script = tmp_path / "piper_video_task.py"; script.write_text("# adapter test")
    monkeypatch.setenv("PIPER_MODEL_PATH", str(model))
    result = adapters.run_blender_adapter(
        {"video_pipeline": "3d", "render_engine": "blender", "title": "Sunrise city", "script": "A sunrise city"},
        str(tmp_path),
        script_path=str(script),
    )
    assert result["resolution"] == "1920x1080"
    assert result["duration_seconds"] == 10.0
    assert calls[0][calls[0].index("--blender") + 1] == "/usr/bin/blender"
    assert "--brief" in calls[0]


def test_blender_adapter_rejects_non_blender_route(tmp_path):
    with pytest.raises(RuntimeError, match="requires the Blender route"):
        adapters.run_blender_adapter({"video_pipeline": "anime", "render_engine": "wan-zerogpu"}, str(tmp_path))


def test_ffmpeg_editor_trims_concatenates_subtitles_and_mixes_audio(monkeypatch, tmp_path):
    source = tmp_path / "source.mp4"; source.write_bytes(b"source")
    source2 = tmp_path / "source2.mp4"; source2.write_bytes(b"source2")
    audio = tmp_path / "music.wav"; audio.write_bytes(b"audio")
    subtitle = tmp_path / "captions.srt"; subtitle.write_text("1\\n00:00:00,000 --> 00:00:01,000\\nHello\\n")
    calls = []
    def fake_run(command, **kwargs):
        calls.append(command)
        if command[0] == "ffprobe":
            return type("Completed", (), {"returncode": 0, "stdout": json.dumps({"format":{"duration":"2.0"}, "streams":[{"codec_type":"video","codec_name":"h264","width":1920,"height":1080},{"codec_type":"audio","codec_name":"aac"}]}), "stderr": ""})()
        target = Path(command[-1])
        target.write_bytes(b"rendered")
        return type("Completed", (), {"returncode": 0, "stdout":"", "stderr":""})()
    monkeypatch.setattr(adapters.subprocess, "run", fake_run)
    result = adapters.run_ffmpeg_editor_adapter({
        "source_media": [str(source), str(source2)],
        "clips": [{"path": str(source), "start_seconds": 1, "duration_seconds": 1},
                  {"path": str(source2), "start_seconds": 0, "duration_seconds": 1}],
        "subtitles_path": str(subtitle), "audio_mix_path": str(audio),
        "audio_mix_volume": 0.2, "resolution": "1080p",
    }, str(tmp_path), source_root=str(tmp_path))
    assert result["resolution"] == "1920x1080"
    ffmpeg_calls = [call for call in calls if call[0] == "ffmpeg"]
    assert len(ffmpeg_calls) >= 3
    assert any("concat" in " ".join(call) for call in ffmpeg_calls)
    assert any("subtitles=" in " ".join(call) for call in ffmpeg_calls)
    assert any("volume=0.2" in " ".join(call) for call in ffmpeg_calls)


def test_ffmpeg_editor_rejects_paths_outside_source_root(tmp_path):
    with pytest.raises(RuntimeError, match="outside the allowed source directory"):
        adapters.run_ffmpeg_editor_adapter(
            {"source_media": ["/etc/passwd"]}, str(tmp_path), source_root=str(tmp_path)
        )
