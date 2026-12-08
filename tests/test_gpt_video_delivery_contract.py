import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_core_three_company_role_registry_is_a_database_safe_dry_run():
    result = subprocess.run(
        [sys.executable, str(ROOT / "academy/company-role-registry-dry-run.py"), "--group", "core-three"],
        cwd=ROOT, capture_output=True, text=True, check=True,
    )
    plan = json.loads(result.stdout)
    assert plan["mode"] == "dry-run"
    assert plan["database_mutation"] is False
    assert set(plan["company_groups"]) == {"Vyom Construction", "Game", "Video"}
    assert plan["role_count"] == 137
    assert all(role["placement"] == "graduate_only" for role in plan["roles"])


def test_anime_handoff_points_to_the_colab_wan21_v2_notebook_and_never_uploads():
    source = (ROOT / "scripts/video_production_pipeline.py").read_text(encoding="utf-8")
    notebook_path = ROOT / "video-factory/colab/Autopolis_Wan21_Colab_v2.ipynb"
    assert notebook_path.is_file()
    assert '"notebook":"video-factory/colab/Autopolis_Wan21_Colab_v2.ipynb"' in source
    assert '"upload_allowed":False' in source
    assert '"publish_mode":"draft"' in source


def test_wan21_colab_notebook_is_draft_only():
    notebook = json.loads((ROOT / "video-factory/colab/Autopolis_Wan21_Colab_v2.ipynb").read_text(encoding="utf-8"))
    source = "\n".join("".join(cell.get("source", [])) for cell in notebook["cells"])
    assert "public_upload=False" in source
    assert "auto_publish=False" in source
    assert "youtube" not in source.lower() or "not done by this notebook" in source.lower()


def test_vertical_ffmpeg_assembly_has_output_validation_and_no_publish_action():
    script = (ROOT / "video-factory/colab/assemble_vertical.sh").read_text(encoding="utf-8")
    assert "ffmpeg" in script and "ffprobe" in script
    assert "1080,1920" in script
    assert "h264" in script and "aac" in script
    assert "'public_upload':False" in script or '"public_upload":False' in script
