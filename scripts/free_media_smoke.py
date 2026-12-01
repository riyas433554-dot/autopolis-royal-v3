#!/usr/bin/env python3
"""Free CPU smoke tests for the Autopolis media toolchain.

This is infrastructure validation on an ephemeral public CI runner, not proof
that the production company worker is deployed or that cinematic quality passes.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import shutil
import subprocess
import wave
from pathlib import Path


def run(command: list[str], log_path: Path, *, timeout: int = 240) -> str:
    result = subprocess.run(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        timeout=timeout,
        check=False,
    )
    log_path.write_text(result.stdout, encoding="utf-8")
    if result.returncode:
        raise RuntimeError(
            f"Command failed ({result.returncode}): {' '.join(command)}; "
            f"see {log_path}"
        )
    return result.stdout


def require_binary(name: str) -> str:
    path = shutil.which(name)
    if not path:
        raise RuntimeError(f"Required executable missing: {name}")
    return path


def make_sfx(path: Path) -> None:
    rate = 22050
    duration = 0.35
    frames = int(rate * duration)
    with wave.open(str(path), "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(rate)
        pcm = bytearray()
        for index in range(frames):
            t = index / rate
            envelope = min(1.0, t / 0.02, (duration - t) / 0.08)
            sample = int(0.32 * max(0.0, envelope) * math.sin(2 * math.pi * 660 * t) * 32767)
            pcm.extend(sample.to_bytes(2, byteorder="little", signed=True))
        output.writeframes(pcm)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--godot", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()

    out = Path(args.output).resolve()
    out.mkdir(parents=True, exist_ok=True)
    blender = require_binary("blender")
    ffmpeg = require_binary("ffmpeg")
    ffprobe = require_binary("ffprobe")
    espeak = require_binary("espeak-ng")
    godot = str(Path(args.godot).resolve())
    if not Path(godot).is_file():
        raise RuntimeError(f"Godot executable missing: {godot}")

    # Blender CGI/VFX smoke: create a procedural scene and render one frame.
    blender_script = out / "blender_smoke.py"
    blender_script.write_text(
        """
import bpy
from mathutils import Vector
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 0))
cube = bpy.context.object
cube.name = 'AutopolisSmokeCube'
cube.rotation_euler = (0.35, 0.45, 0.2)
bpy.ops.object.shade_smooth()
bpy.ops.object.camera_add(location=(4, -6, 4))
camera = bpy.context.object
direction = Vector((0, 0, 0)) - camera.location
camera.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
bpy.context.scene.camera = camera
bpy.ops.object.light_add(type='AREA', location=(2, -3, 5))
light = bpy.context.object
light.data.energy = 500
light.data.shape = 'DISK'
light.data.size = 5
scene = bpy.context.scene
scene.render.engine = 'BLENDER_EEVEE_NEXT' if bpy.app.version >= (4, 2, 0) else 'BLENDER_EEVEE'
scene.render.resolution_x = 320
scene.render.resolution_y = 180
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.filepath = r'""" + str(out / "blender-frame.png") + """'
scene.render.film_transparent = False
scene.world.color = (0.08, 0.08, 0.08)
scene.render.image_settings.color_mode = 'RGBA'
bpy.ops.render.render(write_still=True)
"""
        ,
        encoding="utf-8",
    )
    run([blender, "--background", "--factory-startup", "--python", str(blender_script)],
        out / "blender.log", timeout=480)
    if not (out / "blender-frame.png").is_file():
        raise RuntimeError("Blender exited successfully but did not create its frame")

    # Deterministic original SFX and a CPU local TTS sanity sample.
    sfx = out / "procedural-sfx.wav"
    make_sfx(sfx)
    voice = out / "espeak-voice-smoke.wav"
    run([espeak, "-w", str(voice), "Autopolis free CPU voice smoke test."],
        out / "espeak.log", timeout=120)

    # Godot headless import and tiny runtime scene (no export templates needed).
    project = out / "godot-project"
    project.mkdir()
    (project / "project.godot").write_text(
        'config_version=5\n[application]\nconfig/name="AutopolisMediaSmoke"\n'
        'run/main_scene="res://main.tscn"\n',
        encoding="utf-8",
    )
    (project / "main.tscn").write_text(
        '[gd_scene load_steps=2 format=3]\n'
        '[ext_resource type="Script" path="res://main.gd" id="1"]\n'
        '[node name="Smoke" type="Node"]\n'
        'script = ExtResource("1")\n',
        encoding="utf-8",
    )
    (project / "main.gd").write_text(
        'extends Node\nfunc _ready():\n'
        '    print("GODOT_SMOKE_OK")\n'
        '    get_tree().quit()\n',
        encoding="utf-8",
    )
    run([godot, "--headless", "--path", str(project), "--editor", "--quit"],
        out / "godot-import.log", timeout=240)
    runtime = run([godot, "--headless", "--path", str(project), "--quit-after", "5"],
                  out / "godot-runtime.log", timeout=120)
    if "GODOT_SMOKE_OK" not in runtime:
        raise RuntimeError("Godot runtime did not print its smoke marker")

    # FFmpeg editing/compositing/mux and ffprobe artifact verification.
    video = out / "cpu-composite-smoke.mp4"
    run([
        ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
        "-loop", "1", "-framerate", "24", "-i", str(out / "blender-frame.png"),
        "-i", str(sfx), "-i", str(voice),
        "-filter_complex",
        "[0:v]drawbox=x=8:y=8:w=190:h=34:color=black@0.65:t=fill,drawtext=text='AUTOPOLIS CPU SMOKE':x=14:y=15:fontsize=14:fontcolor=white[v];"
        "[1:a]volume=0.25[sfx];[2:a]volume=0.7[voice];[sfx][voice]amix=inputs=2:duration=shortest[a]",
        "-map", "[v]", "-map", "[a]", "-t", "1.2",
        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "96k", str(video),
    ], out / "ffmpeg.log", timeout=240)
    probe = run([
        ffprobe, "-v", "error", "-show_streams", "-show_format",
        "-of", "json", str(video),
    ], out / "ffprobe.log", timeout=120)
    metadata = json.loads(probe)
    streams = metadata.get("streams", [])
    if not any(stream.get("codec_type") == "video" for stream in streams):
        raise RuntimeError("ffprobe found no video stream")
    if not any(stream.get("codec_type") == "audio" for stream in streams):
        raise RuntimeError("ffprobe found no audio stream")
    (out / "receipt.json").write_text(json.dumps({
        "status": "passed",
        "runner": "GitHub-hosted ubuntu-24.04 CPU",
        "tools": {
            "blender": run([blender, "--version"], out / "blender-version.log").splitlines()[0],
            "ffmpeg": run([ffmpeg, "-version"], out / "ffmpeg-version.log").splitlines()[0],
            "godot": run([godot, "--headless", "--version"], out / "godot-version.log").strip(),
            "voice": "espeak-ng CPU smoke (not a premium/natural voice quality claim)",
        },
        "outputs": [video.name, sfx.name, voice.name, "blender-frame.png"],
        "checks": ["Blender procedural CGI frame", "Godot headless import/runtime",
                   "original procedural SFX WAV", "CPU TTS WAV", "FFmpeg composite/mux",
                   "ffprobe audio+video streams"],
        "production_worker_verified": False,
        "cinematic_quality_verified": False,
    }, indent=2), encoding="utf-8")
    print("FREE_MEDIA_SMOKE_PASS")


if __name__ == "__main__":
    main()
