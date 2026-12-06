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


def test_task_record_rejects_unknown_executor():
    import pytest
    with pytest.raises(ValueError, match="executor must be script or llm_agent"):
        pipeline.task_record("run-1",1,"Stage",{},"out","done",{"passed":True},executor="pretend_agent")


def test_blender_cinematic_effects_are_opt_in_and_cpu_budgeted(tmp_path):
    scene = tmp_path / "scene.py"
    pipeline.make_blender_scene(scene, 1)
    source = scene.read_text()
    assert 'os.environ.get("AUTOPOLIS_CINEMATIC_EFFECTS","0")=="1"' in source
    assert 'sky.sky_type="NISHITA"' in source
    assert 'glare.glare_type="FOG_GLOW"' in source
    assert 'taa_render_samples=8' in source or 'taa_render_samples=8' in source.replace(" ", "")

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
