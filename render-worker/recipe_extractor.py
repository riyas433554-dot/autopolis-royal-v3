"""Local-only, auditable ffprobe/ffmpeg Recipe Card extraction."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Sequence

ALLOWED_BINARIES = {"ffprobe", "ffmpeg"}
ALLOWED_MEDIA_SUFFIXES = {".mp4", ".mov", ".mkv", ".webm", ".m4v"}
MAX_MEDIA_BYTES = 2 * 1024 * 1024 * 1024
DEFAULT_TIMEOUT_SECONDS = 300


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _redact_args(args: Sequence[str]) -> list[str]:
    """Keep the ledger reproducible without persisting full local paths."""
    redacted: list[str] = []
    hide_next = False
    for arg in args:
        if hide_next:
            redacted.append("<local-path>")
            hide_next = False
            continue
        redacted.append(arg)
        if arg in {"-i"}:
            hide_next = True
    if redacted and redacted[-1] != "<local-path>":
        redacted[-1] = "<output-or-target>" if redacted[-1] and not redacted[-1].startswith("-") else redacted[-1]
    return redacted


def run_tool(
    binary: str,
    args: Sequence[str],
    *,
    timeout_seconds: int,
    ledger_path: str | Path,
) -> subprocess.CompletedProcess[str]:
    """Run only an allowlisted executable using argv, shell=False and a timeout."""
    if binary not in ALLOWED_BINARIES:
        raise ValueError(f"Tool is not allowlisted: {binary}")
    if timeout_seconds < 1 or timeout_seconds > 900:
        raise ValueError("timeout_seconds must be between 1 and 900")
    if not isinstance(args, (list, tuple)) or any(not isinstance(arg, str) or "\x00" in arg for arg in args):
        raise ValueError("args must be a list of safe strings")
    started = time.monotonic()
    record = {
        "timestamp": _utc_now(),
        "tool": binary,
        "args": _redact_args(args),
        "shell": False,
        "timeout_seconds": timeout_seconds,
    }
    try:
        executable = shutil.which(binary)
        if not executable:
            record.update({
                "status": "missing_binary",
                "exit_code": None,
                "timed_out": False,
                "duration_seconds": round(time.monotonic() - started, 3),
            })
            raise FileNotFoundError(f"Required allowlisted tool is unavailable: {binary}")
        result = subprocess.run(
            [executable, *args],
            shell=False,
            timeout=timeout_seconds,
            capture_output=True,
            text=True,
            check=False,
        )
        record.update({
            "status": "completed" if result.returncode == 0 else "failed",
            "exit_code": result.returncode,
            "timed_out": False,
            "duration_seconds": round(time.monotonic() - started, 3),
        })
        if result.returncode != 0:
            record["stderr_tail"] = (result.stderr or "")[-1200:]
            raise RuntimeError(f"{binary} failed with exit code {result.returncode}")
        return result
    except subprocess.TimeoutExpired as exc:
        record.update({
            "status": "timeout",
            "exit_code": None,
            "timed_out": True,
            "duration_seconds": round(time.monotonic() - started, 3),
        })
        record["stderr_tail"] = str(exc)[:1200]
        raise RuntimeError(f"{binary} exceeded {timeout_seconds}s timeout") from exc
    finally:
        ledger = Path(ledger_path)
        ledger.parent.mkdir(parents=True, exist_ok=True)
        with ledger.open("a", encoding="utf-8") as output:
            output.write(json.dumps(record, ensure_ascii=False) + "\n")


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _parse_frame_rate(value: str | None) -> float:
    if not value or value in {"0/0", "N/A"}:
        return 0.0
    try:
        numerator, denominator = value.split("/", 1)
        denominator_value = float(denominator)
        return float(numerator) / denominator_value if denominator_value else 0.0
    except (ValueError, ZeroDivisionError):
        return 0.0


def parse_probe_metadata(probe_json: str) -> dict:
    try:
        payload = json.loads(probe_json)
    except json.JSONDecodeError as exc:
        raise ValueError("ffprobe returned invalid JSON") from exc
    streams = payload.get("streams") or []
    video = next((stream for stream in streams if stream.get("codec_type") == "video"), None)
    if not video:
        raise ValueError("Input has no video stream")
    audio = next((stream for stream in streams if stream.get("codec_type") == "audio"), None)
    duration = float((payload.get("format") or {}).get("duration") or video.get("duration") or 0)
    if duration <= 0:
        raise ValueError("Video duration must be positive")
    return {
        "duration_seconds": round(duration, 3),
        "width": int(video.get("width") or 0),
        "height": int(video.get("height") or 0),
        "video_codec": str(video.get("codec_name") or "unknown"),
        "audio_codec": str(audio.get("codec_name")) if audio else None,
        "frame_rate": str(video.get("avg_frame_rate") or "unknown"),
        "audio_present": audio is not None,
        "container": str((payload.get("format") or {}).get("format_name") or "unknown"),
    }


def parse_scene_cut_times(stderr: str) -> list[float]:
    times = []
    for match in re.finditer(r"pts_time:([0-9]+(?:\.[0-9]+)?)", stderr or ""):
        value = float(match.group(1))
        if value >= 0 and (not times or value - times[-1] > 0.001):
            times.append(round(value, 3))
    return times


def build_recipe_card(
    *,
    source_path: Path,
    source_ref: str,
    metadata: dict,
    scene_cuts_seconds: list[float],
    contact_sheet_ref: str,
    command_ledger_ref: str,
    tool_versions: dict[str, str],
) -> dict:
    duration = float(metadata["duration_seconds"])
    shot_count = len(scene_cuts_seconds) + 1
    average = duration / shot_count
    pacing = "slow" if average >= 8 else "measured" if average >= 4 else "brisk" if average >= 2 else "rapid"
    digest = _sha256(source_path)
    return {
        "schema_version": "1.0",
        "recipe_id": "recipe-" + digest[:16],
        "source": {"source_ref": source_ref, "sha256": digest, "filename": source_path.name},
        "rights": {
            "status": "unknown",
            "owner_verified": False,
            "license_url": None,
            "license_checked_at": None,
            "attribution": None,
        },
        "media_metadata": metadata,
        "analysis": {
            "contact_sheet_ref": contact_sheet_ref,
            "scene_cuts_seconds": scene_cuts_seconds,
            "command_ledger_ref": command_ledger_ref,
            "tool_versions": tool_versions,
        },
        "abstract_recipe": {
            "shot_count": shot_count,
            "average_shot_seconds": round(average, 3),
            "pacing": pacing,
            "transition_pattern": ["cut"] if scene_cuts_seconds else ["single-shot"],
            "creative_notes": [
                "Describe pacing and technique only; do not reproduce protected expression, dialogue, music, logos, characters or likeness."
            ],
        },
        "created_at": _utc_now(),
        "human_review": {"review_status": "pending", "reviewer": None, "reviewed_at": None},
    }


def extract_recipe_card(
    input_path: str | Path,
    output_path: str | Path,
    ledger_path: str | Path,
    *,
    source_ref: str | None = None,
    sample_interval_seconds: int = 4,
    scene_threshold: float = 0.30,
    timeout_seconds: int = DEFAULT_TIMEOUT_SECONDS,
) -> dict:
    raw_input = str(input_path)
    if "://" in raw_input:
        raise ValueError("Remote URLs are not accepted; input must be a supported local video file")
    source = Path(input_path).expanduser().resolve()
    output = Path(output_path).expanduser().resolve()
    ledger = Path(ledger_path).expanduser().resolve()
    if not source.is_file():
        raise FileNotFoundError(f"Local input file not found: {source.name}")
    if source.suffix.lower() not in ALLOWED_MEDIA_SUFFIXES:
        raise ValueError("Input must be a supported local video file")
    if source.stat().st_size <= 0 or source.stat().st_size > MAX_MEDIA_BYTES:
        raise ValueError("Input file size is outside the allowed 1 byte–2 GiB range")
    if sample_interval_seconds < 1 or sample_interval_seconds > 60:
        raise ValueError("sample_interval_seconds must be between 1 and 60")
    if not 0.0 < scene_threshold < 1.0:
        raise ValueError("scene_threshold must be between 0 and 1")

    output.parent.mkdir(parents=True, exist_ok=True)
    ledger.parent.mkdir(parents=True, exist_ok=True)
    contact_sheet = output.with_name(output.stem + ".contact-sheet.jpg")

    probe = run_tool(
        "ffprobe",
        ["-v", "error", "-show_format", "-show_streams", "-of", "json", str(source)],
        timeout_seconds=min(timeout_seconds, 120),
        ledger_path=ledger,
    )
    metadata = parse_probe_metadata(probe.stdout)

    contact_filter = f"fps=1/{sample_interval_seconds},scale=320:-1,tile=4x4"
    run_tool(
        "ffmpeg",
        ["-hide_banner", "-loglevel", "error", "-i", str(source), "-vf", contact_filter,
         "-frames:v", "1", "-y", str(contact_sheet)],
        timeout_seconds=timeout_seconds,
        ledger_path=ledger,
    )
    if not contact_sheet.is_file() or contact_sheet.stat().st_size <= 0:
        raise RuntimeError("ffmpeg contact sheet was not created")

    scene_filter = f"select='gt(scene,{scene_threshold:.2f})',showinfo"
    scene_result = run_tool(
        "ffmpeg",
        ["-hide_banner", "-loglevel", "info", "-i", str(source), "-vf", scene_filter,
         "-an", "-f", "null", "-"],
        timeout_seconds=timeout_seconds,
        ledger_path=ledger,
    )
    scene_cuts = parse_scene_cut_times(scene_result.stderr)

    ffprobe_version = run_tool("ffprobe", ["-version"], timeout_seconds=15, ledger_path=ledger).stdout.splitlines()[0]
    ffmpeg_version = run_tool("ffmpeg", ["-version"], timeout_seconds=15, ledger_path=ledger).stdout.splitlines()[0]
    card = build_recipe_card(
        source_path=source,
        source_ref=source_ref or "local:" + source.name,
        metadata=metadata,
        scene_cuts_seconds=scene_cuts,
        contact_sheet_ref=contact_sheet.name,
        command_ledger_ref=ledger.name,
        tool_versions={"ffprobe": ffprobe_version, "ffmpeg": ffmpeg_version},
    )
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=output.parent, delete=False) as temporary:
        json.dump(card, temporary, ensure_ascii=False, indent=2)
        temporary.write("\n")
        temporary_path = Path(temporary.name)
    os.replace(temporary_path, output)
    return card


def main() -> int:
    parser = argparse.ArgumentParser(description="Extract an abstract, rights-pending Recipe Card from local video.")
    parser.add_argument("--input", required=True, help="Local video file; remote URLs are not accepted")
    parser.add_argument("--output", required=True, help="Recipe Card JSON destination")
    parser.add_argument("--ledger", required=True, help="Append-only JSONL command ledger")
    parser.add_argument("--source-ref", help="Owner-provided source reference ID")
    parser.add_argument("--sample-interval-seconds", type=int, default=4)
    parser.add_argument("--scene-threshold", type=float, default=0.30)
    parser.add_argument("--timeout-seconds", type=int, default=DEFAULT_TIMEOUT_SECONDS)
    args = parser.parse_args()
    extract_recipe_card(
        args.input, args.output, args.ledger, source_ref=args.source_ref,
        sample_interval_seconds=args.sample_interval_seconds,
        scene_threshold=args.scene_threshold,
        timeout_seconds=args.timeout_seconds,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
