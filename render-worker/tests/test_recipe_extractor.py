import json
import subprocess
from pathlib import Path
from types import SimpleNamespace

import pytest

import recipe_extractor as extractor


def test_run_tool_uses_allowlist_shell_false_timeout_and_ledger(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(extractor.shutil, "which", lambda name: "/usr/bin/" + name)

    def fake_run(command, **kwargs):
        calls.append((command, kwargs))
        return SimpleNamespace(returncode=0, stdout="ok", stderr="")

    monkeypatch.setattr(extractor.subprocess, "run", fake_run)
    ledger = tmp_path / "commands.jsonl"
    result = extractor.run_tool(
        "ffprobe", ["-v", "error", "-i", "/private/source.mp4"], timeout_seconds=12, ledger_path=ledger
    )
    assert result.stdout == "ok"
    assert calls[0][0] == ["/usr/bin/ffprobe", "-v", "error", "-i", "/private/source.mp4"]
    assert calls[0][1]["shell"] is False
    assert calls[0][1]["timeout"] == 12
    record = json.loads(ledger.read_text().splitlines()[0])
    assert record["shell"] is False
    assert "<local-path>" in record["args"]


def test_run_tool_rejects_unallowlisted_binary_before_execution(tmp_path):
    with pytest.raises(ValueError, match="not allowlisted"):
        extractor.run_tool("bash", ["-c", "echo unsafe"], timeout_seconds=10, ledger_path=tmp_path / "ledger.jsonl")


def test_run_tool_records_timeout(monkeypatch, tmp_path):
    monkeypatch.setattr(extractor.shutil, "which", lambda name: "/usr/bin/" + name)

    def fake_run(*args, **kwargs):
        raise subprocess.TimeoutExpired(args[0], kwargs["timeout"])

    monkeypatch.setattr(extractor.subprocess, "run", fake_run)
    ledger = tmp_path / "timeout.jsonl"
    with pytest.raises(RuntimeError, match="exceeded"):
        extractor.run_tool("ffmpeg", ["-version"], timeout_seconds=5, ledger_path=ledger)
    record = json.loads(ledger.read_text().splitlines()[0])
    assert record["timed_out"] is True


def test_probe_metadata_and_scene_cut_parser():
    probe = json.dumps({
        "format": {"duration": "12.5", "format_name": "mov,mp4"},
        "streams": [
            {"codec_type": "video", "codec_name": "h264", "width": 1920, "height": 1080, "avg_frame_rate": "24/1"},
            {"codec_type": "audio", "codec_name": "aac"},
        ],
    })
    metadata = extractor.parse_probe_metadata(probe)
    assert metadata["duration_seconds"] == 12.5
    assert metadata["width"] == 1920
    assert metadata["audio_present"] is True
    cuts = extractor.parse_scene_cut_times("frame pts_time:1.250\nframe pts_time:4.000\nframe pts_time:4.000")
    assert cuts == [1.25, 4.0]


def test_recipe_card_is_abstract_and_rights_pending(tmp_path):
    source = tmp_path / "clip.mp4"
    source.write_bytes(b"fixture-video")
    card = extractor.build_recipe_card(
        source_path=source,
        source_ref="fixture:clip",
        metadata={
            "duration_seconds": 10.0, "width": 1920, "height": 1080,
            "video_codec": "h264", "audio_codec": "aac", "frame_rate": "24/1",
            "audio_present": True, "container": "mp4",
        },
        scene_cuts_seconds=[2.0, 6.0],
        contact_sheet_ref="clip.contact-sheet.jpg",
        command_ledger_ref="commands.jsonl",
        tool_versions={"ffprobe": "fixture", "ffmpeg": "fixture"},
    )
    assert card["abstract_recipe"]["shot_count"] == 3
    assert card["abstract_recipe"]["average_shot_seconds"] == pytest.approx(3.333, abs=0.001)
    assert card["rights"]["status"] == "unknown"
    assert card["rights"]["owner_verified"] is False
    assert card["human_review"]["review_status"] == "pending"
    assert len(card["source"]["sha256"]) == 64


def test_extract_recipe_card_requires_local_supported_file(tmp_path):
    source = tmp_path / "remote.mp4"
    source.write_bytes(b"fixture")
    with pytest.raises(ValueError, match="supported local video"):
        extractor.extract_recipe_card("https://example.invalid/video.mp4", tmp_path / "out.json", tmp_path / "ledger.jsonl")


def test_missing_binary_is_recorded_in_ledger(monkeypatch, tmp_path):
    monkeypatch.setattr(extractor.shutil, "which", lambda name: None)
    ledger = tmp_path / "missing.jsonl"
    with pytest.raises(FileNotFoundError, match="unavailable"):
        extractor.run_tool("ffprobe", ["-version"], timeout_seconds=5, ledger_path=ledger)
    record = json.loads(ledger.read_text().splitlines()[0])
    assert record["status"] == "missing_binary"
    assert record["timed_out"] is False
