import json
import sys
from pathlib import Path
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import render_scene_bundle as bundle


def make_bundle(tmp_path, executor="llm_agent"):
    (tmp_path / "scene.py").write_text(
        "import bpy\n# AUTOPOLIS_ASSET_MANIFEST\n# bpy.ops.import_scene.gltf\n# mist.hide_render\n# step=args[3]\n",
        encoding="utf-8",
    )
    (tmp_path / "shot-plan.json").write_text(json.dumps({
        "shot_id": "shot-01", "duration_seconds": 3, "shot_index": 1
    }), encoding="utf-8")
    (tmp_path / "bundle.json").write_text(json.dumps({
        "schema_version": 1, "executor": executor
    }), encoding="utf-8")
    return tmp_path


def test_validate_bundle_returns_sender_executor_and_shot_contract(tmp_path):
    root = make_bundle(tmp_path)
    result = bundle.validate_bundle(root)
    assert result["executor"] == "llm_agent"
    assert result["shot"]["shot_id"] == "shot-01"
    assert result["shot"]["duration_seconds"] == 3


def test_validate_bundle_accepts_script_fallback_but_rejects_unknown_executor(tmp_path):
    root = make_bundle(tmp_path, "script")
    assert bundle.validate_bundle(root)["executor"] == "script"
    (root / "bundle.json").write_text('{"schema_version":1,"executor":"pretend"}', encoding="utf-8")
    with pytest.raises(ValueError, match="executor"):
        bundle.validate_bundle(root)


def test_validate_bundle_rejects_missing_scene_and_invalid_shot_duration(tmp_path):
    root = make_bundle(tmp_path)
    (root / "scene.py").unlink()
    with pytest.raises(ValueError, match="scene.py"):
        bundle.validate_bundle(root)
    (root / "scene.py").write_text(
        "import bpy\nAUTOPOLIS_ASSET_MANIFEST bpy.ops.import_scene.gltf mist.hide_render step=args[3]",
        encoding="utf-8",
    )
    (root / "shot-plan.json").write_text('{"shot_id":"shot-01","duration_seconds":0,"shot_index":1}', encoding="utf-8")
    with pytest.raises(ValueError, match="duration"):
        bundle.validate_bundle(root)
