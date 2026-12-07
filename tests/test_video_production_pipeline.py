from pathlib import Path
import sys, wave
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import video_production_pipeline as pipeline

def test_task_record_has_auditable_owner_input_output_and_qc():
    r=pipeline.task_record("run-1",1,"Brief + Reference Analyst",{"brief":"test"},"stages/01/analysis.json","done",{"passed":True})
    assert r["task_id"].startswith("run-1-01-")
    assert r["agent_role"]=="Brief + Reference Analyst" and r["input"]=={"brief":"test"}
    assert r["executor"]=="script" and r["stage_duration_seconds"]>=0
    assert r["output_path"]=="stages/01/analysis.json" and r["qc_result"]["passed"] is True and r["errors"]==[]

def test_task_record_preserves_failure_reason():
    r=pipeline.task_record("run-1",4,"Generation",{},"generation/","error",{"passed":False},"Blender exited 1")
    assert r["status"]=="error" and r["errors"]==["Blender exited 1"]

def test_procedural_music_is_stereo_pcm_with_expected_duration(tmp_path):
    p=tmp_path/"music.wav"; pipeline.make_procedural_audio(p,1.0,"music",8000)
    with wave.open(str(p),"rb") as w: assert w.getnchannels()==2 and w.getframerate()==8000 and w.getnframes()==8000

def test_eight_specialist_roles_are_unique():
    assert len(pipeline.STAGES)==8 and len({x[0] for x in pipeline.STAGES})==8


def test_motion_score_distinguishes_changed_frames(tmp_path):
    from PIL import Image
    a=tmp_path/"a.png"; b=tmp_path/"b.png"
    Image.new("RGB",(32,32),(0,0,0)).save(a); Image.new("RGB",(32,32),(255,255,255)).save(b)
    assert pipeline.motion_score(a,b)>1.0


def test_shot_plan_has_six_three_second_varied_camera_shots():
    shots = pipeline.build_shot_plan("blender")
    assert len(shots) == 6
    assert sum(s["duration_seconds"] for s in shots) == 18
    assert len({s["camera"] for s in shots}) == 6
    assert all(s["lens_mm"] > 0 and s["angle"] for s in shots)

def test_task_record_rejects_unknown_executor():
    import pytest
    with pytest.raises(ValueError, match="executor must be script or llm_agent"):
        pipeline.task_record("run-1",1,"Stage",{},"out","done",{"passed":True},executor="pretend_agent")


def test_blender_cinematic_effects_are_removed_from_scene_render():
    import tempfile
    scene = Path(tempfile.gettempdir()) / "autopolis-city-scene-no-compositor.py"
    pipeline.make_blender_scene(scene, 1)
    source = scene.read_text()
    assert "NISHITA" not in source
    assert "CompositorNodeGlare" not in source
    assert "ShaderNodeTexSky" not in source
    assert 'scene.render.fps=12' in source
    assert 'scene.render.resolution_x=854 if mode=="preview" else 960' in source


def test_command_timeout_writes_partial_log(tmp_path, monkeypatch):
    import subprocess
    def timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired(args[0], kwargs["timeout"], output=b"partial blender output")
    monkeypatch.setattr(subprocess, "run", timeout)
    log = tmp_path / "render.log"
    import pytest
    with pytest.raises(RuntimeError, match="timed out after 3s"):
        pipeline.run(["blender"], log, timeout=3)
    assert "partial blender output" in log.read_text()
    assert "AUTOPOLIS_TIMEOUT_SECONDS=3" in log.read_text()


def test_alley_scene_profile_uses_cheap_preview_and_low_resolution_animation():
    import tempfile
    scene = Path(tempfile.gettempdir()) / "autopolis-city-scene-test.py"
    pipeline.make_blender_scene(scene, 1)
    source = scene.read_text()
    assert 'resolution_x=854 if mode=="preview" else 960' in source
    assert 'resolution_y=480 if mode=="preview" else 540' in source
    assert 'scene.render.fps=12' in source and 'scene.frame_end=36' in source
    for token in ("wet road", "left pavement", "Poly Haven asset group", "covered_car", "street_lamp_01", "Low-density volumetric alley mist", "Poly Haven city dusk HDRI"):
        assert token in source
    assert 'bpy.ops.render.render(write_still=True)' in source

def test_ffmpeg_grade_is_in_postprocess_and_upload_excludes_frames():
    root = Path(__file__).resolve().parents[1]
    code = (root / "scripts/video_production_pipeline.py").read_text()
    workflow = (root / ".github/workflows/video-production-e2e.yml").read_text()
    for token in ("gblur=sigma=14", "blend=all_mode=screen", "noise=alls=4", "vignette=PI/5", "drawbox"):
        assert token in code
    assert "scale=1920:1080:flags=lanczos,fps=24" in code
    assert "artifacts/video-production/**" not in workflow
    assert "publish-package/**" in workflow and "frames/**" not in workflow


def test_subtitle_filter_path_escaping():
    assert pipeline.escape_subtitle_filter_path(r"C:\video's:final.srt") == "C\\:\\\\video\\'s\\:final.srt"

def test_post_filtergraph_executes_in_ffmpeg_lavfi(tmp_path):
    import shutil, subprocess
    import pytest
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        pytest.skip("FFmpeg is required for the filtergraph integration test")
    subtitle = tmp_path / "captions.srt"
    subtitle.write_text("1\n00:00:00,000 --> 00:00:01,000\nFilter graph test\n", encoding="utf-8")
    graph = tmp_path / "post.ffgraph"
    graph.write_text(pipeline.build_post_filtergraph(subtitle, include_audio=True), encoding="utf-8")
    result = subprocess.run(
        [ffmpeg, "-hide_banner", "-loglevel", "error",
         "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24:duration=1",
         "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=1",
         "-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000:duration=1",
         "-f", "lavfi", "-i", "sine=frequency=660:sample_rate=48000:duration=1",
         "-filter_complex_script", str(graph), "-map", "[v]", "-map", "[a]",
         "-t", "1", "-f", "null", "-"],
        text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        timeout=45, check=False,
    )
    assert result.returncode == 0, result.stdout

def test_post_filtergraph_separates_video_and_audio_chains():
    graph = pipeline.build_post_filtergraph("captions.srt", include_audio=True)
    assert "[v];\n[1:a]volume=1.0[vo]" in graph

def test_scene_requires_poly_haven_asset_manifest_and_no_placeholder_facade_boxes():
    import tempfile
    scene=Path(tempfile.gettempdir())/'polyhaven-scene-contract.py'
    pipeline.make_blender_scene(scene,1)
    source=scene.read_text()
    import ast
    ast.parse(source)
    assert 'AUTOPOLIS_ASSET_MANIFEST' in source
    assert 'bpy.ops.import_scene.gltf' in source
    assert 'append_asset_material' in source
    assert 'ShaderNodeTexEnvironment' in source
    assert 'cube("brick alley facade"' not in source
    assert 'cube("parked car body"' not in source
    assert 'cube("wet road"' not in source
    assert 'cube("left pavement"' not in source
    assert 'bpy.ops.preferences.addon_enable(module="io_scene_gltf2")' in source

def test_pipeline_uses_explicit_script_fallback_without_llm_and_writes_review_receipt():
    code=(Path(__file__).resolve().parents[1]/"scripts/video_production_pipeline.py").read_text()
    assert "LLM Scene Artist/Reviewer credentials are required" not in code
    assert 'write_json(final_review_path' in code
    assert '"review_status":"script_fallback"' in code
    assert 'executor=generation_executor' in code
    assert 'if scene_agent_used' in code

def test_scene_uses_volume_scatter_and_sun_bounce():
    import tempfile
    scene=Path(tempfile.gettempdir())/'volume-fog-scene.py'
    pipeline.make_blender_scene(scene,1)
    source=scene.read_text()
    assert 'ShaderNodeVolumePrincipled' in source
    assert 'cube("thin fog layer"' not in source
    assert 'sun glow bounce' in source
    assert 'step=args[3]' in source
