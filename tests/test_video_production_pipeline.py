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
