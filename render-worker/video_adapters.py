"""Small, explicit adapters for the existing Blender/Piper and FFmpeg toolchains."""
from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path


def _run(command: list[str], *, timeout: int = 7200) -> subprocess.CompletedProcess:
    result = subprocess.run(command, capture_output=True, text=True, timeout=timeout, check=False)
    if result.returncode:
        raise RuntimeError(f"Video adapter command failed ({result.returncode}): {result.stderr[-1200:]}")
    return result


def _probe(path: Path) -> dict:
    result = _run([
        os.getenv("FFPROBE_BIN", "ffprobe"), "-v", "error", "-show_streams",
        "-show_format", "-of", "json", str(path),
    ], timeout=180)
    data = json.loads(result.stdout)
    video = next((stream for stream in data.get("streams", []) if stream.get("codec_type") == "video"), None)
    if not video:
        raise RuntimeError("Adapter output has no video stream")
    audio = next((stream for stream in data.get("streams", []) if stream.get("codec_type") == "audio"), None)
    return {
        "resolution": f'{int(video.get("width") or 0)}x{int(video.get("height") or 0)}',
        "duration_seconds": float(data.get("format", {}).get("duration") or 0),
        "video_codec": video.get("codec_name"),
        "audio_codec": audio.get("codec_name") if audio else None,
        "size_bytes": path.stat().st_size,
        "ffprobe": data,
    }


def run_blender_adapter(task: dict, output_dir: str, *, script_path: str | None = None) -> dict:
    if task.get("video_pipeline") != "3d" or task.get("render_engine") != "blender":
        raise RuntimeError("Blender adapter requires the Blender route (video_pipeline=3d, render_engine=blender)")
    blender = os.getenv("BLENDER_BIN", "blender")
    piper = os.getenv("PIPER_BIN", "piper")
    model = os.getenv("PIPER_MODEL_PATH", "").strip()
    if not model or not Path(model).is_file():
        raise RuntimeError("PIPER_MODEL_PATH must point to an installed Piper voice model")
    script = Path(script_path) if script_path else Path(__file__).resolve().parent / "scripts" / "piper_video_task.py"
    if not script.is_file() and script_path is None:
        script = Path(__file__).resolve().parents[1] / "scripts" / "piper_video_task.py"
    if not script.is_file():
        raise RuntimeError(f"Existing Blender/Piper task script not found: {script}")
    output = Path(output_dir).resolve()
    output.mkdir(parents=True, exist_ok=True)
    brief = str(task.get("script") or task.get("description") or task.get("title") or "").strip()
    if not brief:
        raise RuntimeError("Blender task brief is empty")
    _run([
        piper and os.getenv("PYTHON_BIN", "python3"), str(script),
        "--blender", blender, "--piper", piper, "--model", model,
        "--output", str(output), "--brief", brief,
    ], timeout=int(os.getenv("BLENDER_TASK_TIMEOUT_SECONDS", "14400")))
    receipt_path = output / "video-receipt.json"
    if not receipt_path.is_file():
        raise RuntimeError("Blender task script did not produce video-receipt.json")
    receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
    video = Path(str(receipt.get("video") or "")).resolve()
    if not video.is_file() or video.stat().st_size <= 0:
        raise RuntimeError("Blender task receipt points to a missing or empty MP4")
    measured = _probe(video)
    if receipt.get("status") != "passed":
        raise RuntimeError("Blender task receipt did not pass its own QC")
    if measured["resolution"] != receipt.get("resolution"):
        raise RuntimeError("Blender receipt resolution does not match ffprobe")
    if abs(measured["duration_seconds"] - float(receipt.get("duration_seconds") or 0)) > 0.15:
        raise RuntimeError("Blender receipt duration does not match ffprobe")
    return {**receipt, **measured, "video": str(video), "adapter": "scripts/piper_video_task.py"}


def _inside_root(value: str, root: Path) -> Path:
    path = Path(value).resolve()
    try:
        path.relative_to(root)
    except ValueError as exc:
        raise RuntimeError(f"Media path is outside the allowed source directory: {path}") from exc
    if not path.is_file() or path.stat().st_size <= 0:
        raise RuntimeError(f"Source media file is missing or empty: {path}")
    return path


def run_ffmpeg_editor_adapter(task: dict, output_dir: str, *, source_root: str | None = None) -> dict:
    root = Path(source_root or os.getenv("VIDEO_SOURCE_DIR", "/data/source-media")).resolve()
    output = Path(output_dir).resolve()
    output.mkdir(parents=True, exist_ok=True)
    clips = task.get("clips") or [{"path": item} for item in task.get("source_media", [])]
    if not clips:
        raise RuntimeError("FFmpeg editor requires at least one source_media clip")
    normalized = []
    for index, clip in enumerate(clips):
        source = _inside_root(str(clip.get("path") or ""), root)
        start = max(0.0, float(clip.get("start_seconds") or 0))
        duration = float(clip.get("duration_seconds") or 0)
        if duration <= 0:
            raise RuntimeError("Every FFmpeg editor clip requires a positive duration_seconds")
        target = output / f"normalized-{index:03d}.mp4"
        _run([
            os.getenv("FFMPEG_BIN", "ffmpeg"), "-y", "-hide_banner", "-loglevel", "error",
            "-ss", str(start), "-i", str(source), "-t", str(duration),
            "-vf", "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p",
            "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", str(target),
        ])
        if not target.is_file() or target.stat().st_size <= 0:
            raise RuntimeError(f"FFmpeg failed to normalize clip {index + 1}")
        normalized.append(target)

    concat_list = output / "concat-list.txt"
    concat_list.write_text("".join(f"file '{path.as_posix()}'\n" for path in normalized), encoding="utf-8")
    joined = output / "joined.mp4"
    _run([
        os.getenv("FFMPEG_BIN", "ffmpeg"), "-y", "-hide_banner", "-loglevel", "error",
        "-f", "concat", "-safe", "0", "-i", str(concat_list), "-c:v", "libx264",
        "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-an", str(joined),
    ])

    final = output / "ffmpeg-edited.mp4"
    command = [os.getenv("FFMPEG_BIN", "ffmpeg"), "-y", "-hide_banner", "-loglevel", "error", "-i", str(joined)]
    audio_path = task.get("audio_mix_path")
    if audio_path:
        audio = _inside_root(str(audio_path), root)
        command += ["-i", str(audio)]
    filters = []
    subtitle_path = task.get("subtitles_path")
    if subtitle_path:
        subtitles = _inside_root(str(subtitle_path), root)
        filters.append("subtitles='" + str(subtitles).replace(":", r"\\:").replace("'", r"\\'") + "'")
    if audio_path:
        volume = min(1.0, max(0.0, float(task.get("audio_mix_volume", 0.2))))
        filters.append(f"[1:a]volume={volume}[mixed]")
    if filters:
        if audio_path and subtitle_path:
            command += ["-filter_complex", "[0:v]" + filters[0] + "[v];" + filters[1]]
            command += ["-map", "[v]", "-map", "[mixed]"]
        elif audio_path:
            command += ["-filter_complex", filters[0], "-map", "0:v:0", "-map", "[mixed]"]
        else:
            command += ["-vf", filters[0], "-map", "0:v:0", "-an"]
    else:
        command += ["-map", "0:v:0", "-an"]
    command += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]
    if audio_path:
        command += ["-c:a", "aac", "-b:a", "192k", "-shortest"]
    else:
        command += ["-an"]
    command += ["-movflags", "+faststart", str(final)]
    _run(command)
    if not final.is_file() or final.stat().st_size <= 0:
        raise RuntimeError("FFmpeg editor did not produce a non-empty MP4")
    measured = _probe(final)
    receipt = {"status": "passed", "video": str(final), "pipeline": ["trim", "concat", "subtitles", "audio mix", "FFmpeg H.264/AAC"], **measured}
    (output / "video-receipt.json").write_text(json.dumps(receipt, indent=2), encoding="utf-8")
    return receipt
