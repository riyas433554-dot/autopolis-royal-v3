#!/usr/bin/env python3
"""Render a Scene Artist bundle in GitHub Actions without making any LLM calls."""
from __future__ import annotations

import argparse
import json
import os
import subprocess
from pathlib import Path

import download_video_assets as asset_downloader
from video_production_pipeline import validate_scene_artist_source, write_json


def validate_bundle(bundle_dir: Path | str) -> dict:
    root = Path(bundle_dir).resolve()
    scene_path = root / "scene.py"
    plan_path = root / "shot-plan.json"
    manifest_path = root / "bundle.json"
    for required in (scene_path, plan_path, manifest_path):
        if not required.is_file():
            raise ValueError(f"bundle is missing {required.name}")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    executor = manifest.get("executor")
    if executor not in {"script", "llm_agent"}:
        raise ValueError("bundle executor must be script or llm_agent")
    shot = json.loads(plan_path.read_text(encoding="utf-8"))
    if not isinstance(shot, dict) or not str(shot.get("shot_id", "")).startswith("shot-"):
        raise ValueError("shot-plan.json must contain shot_id")
    duration = float(shot.get("duration_seconds", 0))
    if not 0 < duration <= 20:
        raise ValueError("shot duration must be greater than 0 and at most 20 seconds")
    shot_index = int(shot.get("shot_index", 1))
    if shot_index < 1 or shot_index > 6:
        raise ValueError("shot_index must be between 1 and 6")
    source = scene_path.read_text(encoding="utf-8")
    validate_scene_artist_source(source)
    return {"root": root, "scene": scene_path, "shot": shot, "executor": executor}


def run(command: list[str], log: Path, timeout: int = 900, env: dict | None = None) -> None:
    log.parent.mkdir(parents=True, exist_ok=True)
    result = subprocess.run(command, text=True, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, timeout=timeout, check=False, env=env)
    log.write_text(result.stdout, encoding="utf-8")
    if result.returncode:
        detail = log.read_text(encoding="utf-8", errors="replace")[-5000:]
        raise RuntimeError(f"command failed ({result.returncode}): {' '.join(command)}; log={log}; output={detail}")


def verify_final(ffprobe: str, video: Path, expected_duration: float) -> dict:
    result = subprocess.run([ffprobe, "-v", "error", "-show_streams", "-show_format", "-of", "json", str(video)],
                            text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=120, check=False)
    if result.returncode:
        raise RuntimeError("ffprobe failed: " + result.stdout[-2000:])
    data = json.loads(result.stdout)
    stream = next(item for item in data.get("streams", []) if item.get("codec_type") == "video")
    duration = float(data.get("format", {}).get("duration", 0))
    metadata = {"resolution": f'{stream.get("width")}x{stream.get("height")}',
                "video_codec": stream.get("codec_name"), "duration_seconds": duration,
                "bytes": video.stat().st_size}
    if metadata["resolution"] != "1920x1080" or metadata["video_codec"] != "h264":
        raise RuntimeError("final bundle render must be 1920x1080 H.264: " + json.dumps(metadata))
    if abs(duration - expected_duration) > 0.2:
        raise RuntimeError("final bundle render duration mismatch: " + json.dumps(metadata))
    return metadata


def render_bundle(bundle_dir: Path | str, output_dir: Path | str, mode: str,
                  blender: str = "blender", ffmpeg: str = "ffmpeg", ffprobe: str = "ffprobe") -> dict:
    if mode not in {"stills", "final"}:
        raise ValueError("mode must be stills or final")
    bundle = validate_bundle(bundle_dir)
    root = Path(output_dir).resolve()
    root.mkdir(parents=True, exist_ok=True)
    assets_dir = root / "assets" / "polyhaven"
    asset_manifest = asset_downloader.prepare_assets(assets_dir)
    env = os.environ.copy()
    env["AUTOPOLIS_ASSET_MANIFEST"] = str(asset_manifest)
    blender_site = os.environ.get("AUTOPOLIS_BLENDER_SITE")
    if blender_site:
        env["PYTHONPATH"] = os.pathsep.join([blender_site, env.get("PYTHONPATH", "")]).strip(os.pathsep)
    shot = bundle["shot"]
    shot_id = shot["shot_id"]
    shot_dir = root / shot_id
    shot_dir.mkdir(parents=True, exist_ok=True)
    steps = ("base_colour", "shading", "lights", "fog", "post")
    stills = []
    if mode == "stills":
        from PIL import Image
        for step in steps:
            target = shot_dir / f"{step}.png"
            log = shot_dir / f"{step}.log"
            command = [blender, "--background", "--factory-startup", "--python",
                       str(bundle["scene"]), "--", str(shot["shot_index"]), str(target),
                       "preview", step, str(shot["duration_seconds"])]
            run(command, log, env=env)
            if not target.is_file():
                candidates = sorted(item.name for item in target.parent.glob(target.stem + "*"))
                detail = log.read_text(encoding="utf-8", errors="replace")[-5000:]
                raise RuntimeError(f"Blender did not produce progressive still: {step}; expected={target}; nearby_files={candidates}; blender_log={detail}")
            with Image.open(target) as image:
                if image.size != (854, 480):
                    raise RuntimeError(f"{step} still is {image.size}, expected 854x480")
            stills.append({"step": step, "path": str(target), "bytes": target.stat().st_size})
    else:
        frames = shot_dir / "frames"
        frames.mkdir(parents=True, exist_ok=True)
        prefix = frames / "frame_"
        run([blender, "--background", "--factory-startup", "--python", str(bundle["scene"]),
             "--", str(shot["shot_index"]), str(prefix), "full", "post",
             str(shot["duration_seconds"])], shot_dir / "blender.log", timeout=1800, env=env)
        output = shot_dir / "shot-1080p.mp4"
        run([ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-framerate", "12",
             "-start_number", "1", "-i", str(prefix) + "%04d.png",
             "-vf", "scale=1920:1080:flags=lanczos,fps=24,format=yuv420p",
             "-t", str(shot["duration_seconds"]), "-c:v", "libx264", "-preset",
             "veryfast", "-crf", "22", "-an", str(output)], shot_dir / "encode.log", 900)
        metadata = verify_final(ffprobe, output, float(shot["duration_seconds"]))
        stills.append({"step": "final", "path": str(output), "bytes": output.stat().st_size, "metadata": metadata})
    receipt = {
        "status": "passed", "mode": mode, "executor": bundle["executor"],
        "shot_id": shot_id, "duration_seconds": shot["duration_seconds"],
        "resolution": "854x480" if mode == "stills" else "1920x1080",
        "progressive_still_count": len(stills) if mode == "stills" else 0,
        "outputs": stills, "asset_manifest": str(asset_manifest),
        "llm_calls_in_ci": 0,
    }
    write_json(root / "bundle-render-receipt.json", receipt)
    return receipt


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--bundle", required=True)
    parser.add_argument("--output", default="artifacts/scene-bundle")
    parser.add_argument("--mode", choices=("stills", "final"), default="stills")
    parser.add_argument("--blender", default="blender")
    parser.add_argument("--ffmpeg", default="ffmpeg")
    parser.add_argument("--ffprobe", default="ffprobe")
    args = parser.parse_args()
    receipt = render_bundle(args.bundle, args.output, args.mode, args.blender, args.ffmpeg, args.ffprobe)
    print(json.dumps(receipt, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
