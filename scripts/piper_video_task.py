#!/usr/bin/env python3
"""Create a real 10-second 1080p Blender shot, Piper narration and FFmpeg master."""
from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path


def run(cmd: list[str], log: Path, timeout: int = 1800) -> str:
    p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                       text=True, timeout=timeout, check=False)
    log.write_text(p.stdout, encoding="utf-8")
    if p.returncode:
        raise RuntimeError(f"exit={p.returncode}: {' '.join(cmd)}; log={log}")
    return p.stdout


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--blender", required=True)
    ap.add_argument("--piper", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--output", required=True)
    a = ap.parse_args()
    out = Path(a.output).resolve()
    frames = out / "frames"
    frames.mkdir(parents=True, exist_ok=True)

    narration_text = (
        "At the edge of a quiet future city, the first light touches the skyline. "
        "A new world of ideas is beginning."
    )
    (out / "narration.txt").write_text(narration_text, encoding="utf-8")
    wav = out / "narration.wav"
    run([a.piper, "--model", a.model, "--output_file", str(wav)],
        out / "piper.log", timeout=300) if False else None
    # Piper CLI reads text from stdin.
    p = subprocess.run([a.piper, "--model", a.model, "--output_file", str(wav)],
                       input=narration_text, text=True, stdout=subprocess.PIPE,
                       stderr=subprocess.STDOUT, timeout=300, check=False)
    (out / "piper.log").write_text(p.stdout, encoding="utf-8")
    if p.returncode or not wav.is_file() or wav.stat().st_size < 1000:
        raise RuntimeError(f"Piper failed or produced an invalid WAV; see {out / 'piper.log'}")

    blend = out / "render_shot.py"
    blend.write_text(r"""
import bpy, math
from mathutils import Vector
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
scene=bpy.context.scene
scene.render.engine='BLENDER_EEVEE'
scene.render.resolution_x=1920
scene.render.resolution_y=1080
scene.render.resolution_percentage=100
scene.render.fps=24
scene.frame_start=1
scene.frame_end=240
scene.render.image_settings.file_format='PNG'
scene.render.filepath=r'""" + str(frames / "frame_") + r"""'
scene.world.color=(0.012,0.022,0.06)
def mat(name,color,metal=0.0,em=0.0):
    m=bpy.data.materials.new(name); m.diffuse_color=(*color,1); m.use_nodes=True
    bs=m.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value=(*color,1)
    bs.inputs['Metallic'].default_value=metal
    bs.inputs['Emission Color'].default_value=(*color,1)
    bs.inputs['Emission Strength'].default_value=em
    return m
navy=mat('Midnight glass',(0.018,0.06,0.13),0.7)
cyan=mat('Neon cyan',(0.02,0.65,0.95),0.25,3.0)
gold=mat('Sunrise gold',(1.0,0.36,0.08),0.1,2.0)
ground=mat('Reflective plaza',(0.025,0.045,0.08),0.55)
bpy.ops.mesh.primitive_plane_add(size=200, location=(0,0,-0.15)); bpy.context.object.data.materials.append(ground)
for i in range(17):
    x=(i-8)*2.4
    h=2.5+((i*17)%7)*1.2
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x,5,h/2))
    ob=bpy.context.object; ob.name='Skyline tower %02d'%i
    ob.dimensions=(1.55,2.2,h); ob.data.materials.append(navy)
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    # luminous vertical window bands
    for z in range(1,int(h),2):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(x-0.79,3.86,z))
        w=bpy.context.object; w.dimensions=(0.035,0.05,0.55); w.data.materials.append(cyan)
bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=1.05, location=(0,5,5.4))
sun=bpy.context.object; sun.name='Rising luminous sun'; sun.data.materials.append(gold)
bpy.ops.object.camera_add(location=(12,-27,9))
cam=bpy.context.object
def aim(obj,pt): obj.rotation_euler=(Vector(pt)-obj.location).to_track_quat('-Z','Y').to_euler()
aim(cam,(0,4,3.4)); scene.camera=cam; cam.data.lens=42
cam.location.x=12
cam.keyframe_insert(data_path='location',frame=1)
cam.location.x=-2
cam.keyframe_insert(data_path='location',frame=240)
for f in range(1,241):
    scene.frame_set(f)
    sun.location.z=5.0+0.55*math.sin((f/240)*math.pi)
    sun.keyframe_insert(data_path='location',frame=f)
bpy.ops.object.light_add(type='AREA', location=(0,-8,14))
key=bpy.context.object; key.data.energy=4500; key.data.shape='DISK'; key.data.size=12
bpy.ops.object.light_add(type='AREA', location=(-9,3,8))
fill=bpy.context.object; fill.data.energy=1800; fill.data.color=(0.08,0.35,1.0); fill.data.size=9
scene.view_settings.view_transform='Standard'
scene.render.image_settings.color_mode='RGB'
scene.render.image_settings.compression=20
scene.render.filepath=r'""" + str(frames / "frame_") + r"""'
scene.render.use_file_extension=True
bpy.ops.render.render(animation=True)
""", encoding="utf-8")
    run([a.blender, "--background", "--factory-startup", "--python", str(blend)],
        out / "blender-render.log", timeout=2400)
    video = out / "video-company-shot-10s-1080p.mp4"
    run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
         "-framerate", "24", "-i", str(frames / "frame_%04d.png"),
         "-i", str(wav), "-t", "10", "-vf",
         "eq=contrast=1.08:saturation=1.15:brightness=-0.015,format=yuv420p",
         "-c:v", "libx264", "-preset", "medium", "-crf", "19",
         "-c:a", "aac", "-b:a", "192k", "-shortest", str(video)],
        out / "ffmpeg-assemble.log", timeout=900)
    probe = json.loads(run(["ffprobe", "-v", "error", "-show_streams",
                            "-show_format", "-of", "json", str(video)],
                           out / "ffprobe.log", timeout=120))
    vs = next(s for s in probe["streams"] if s["codec_type"] == "video")
    duration = float(probe["format"]["duration"])
    if (vs["width"], vs["height"]) != (1920,1080) or not 9.95 <= duration <= 10.05:
        raise RuntimeError(f"unexpected video metadata: {vs.get('width')}x{vs.get('height')} {duration}s")
    receipt = {
        "status": "passed", "video": str(video), "bytes": video.stat().st_size,
        "resolution": f'{vs["width"]}x{vs["height"]}', "duration_seconds": duration,
        "fps": vs.get("r_frame_rate"), "narration_wav": str(wav),
        "narration_bytes": wav.stat().st_size,
        "render_frames": len(list(frames.glob("frame_*.png"))),
        "pipeline": ["Blender CPU animation render", "Piper TTS narration", "FFmpeg H.264/AAC assembly"],
        "quality_note": "Procedural stylized 3D shot; not anime or photoreal generative video."
    }
    (out / "video-receipt.json").write_text(json.dumps(receipt, indent=2), encoding="utf-8")
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()
