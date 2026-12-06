import hashlib
import json
from pathlib import Path

import pytest

from academy.video_academy_review import (
    RUBRIC,
    create_review_packet,
    record_human_review,
)


STAGES = ("base_colour", "shading", "lights", "fog", "post")


def _write(path: Path, data: bytes = b"image"):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def make_candidate(root: Path, license_name="CC0-1.0", placeholder_count=0):
    shot = root / "stages" / "04-generation" / "shot-01"
    for stage in STAGES:
        _write(shot / "reference-steps" / f"{stage}.png", f"{stage}-image".encode())
    _write(shot / "scene.py", b"import bpy\nAUTOPOLIS_ASSET_MANIFEST\nbpy.ops.import_scene.gltf\n")
    _write(shot / "review.json", json.dumps({"shot_id": "shot-01", "review_status": "llm_approved", "approved": True}).encode())
    _write(root / "stages" / "03-scene" / "shot-plan.json", json.dumps({"shots": [{"shot_id": "shot-01"}]}).encode())

    task_records = [{"task_id": f"run-{i:02d}", "qc_result": {}} for i in range(8)]
    task_records[3]["qc_result"] = {
        "passed": True,
        "asset_manifest_valid": True,
        "review_json_count": 1,
        "review_pending_shots": 0,
        "placeholder_building_boxes": placeholder_count,
    }
    _write(root / "task-records.json", json.dumps(task_records).encode())
    _write(root / "final-receipt.json", json.dumps({"status": "passed", "uploaded": False}).encode())

    asset_root = root / "assets" / "polyhaven"
    assets = {"models": [], "hdris": [], "textures": []}
    for group, ids in (
        ("models", ("model-a", "model-b", "model-c")),
        ("hdris", ("hdri-a",)),
        ("textures", ("texture-a", "texture-b")),
    ):
        for asset_id in ids:
            asset_file = _write(asset_root / asset_id / f"{asset_id}.bin", (asset_id + "-asset").encode())
            assets[group].append({
                "id": asset_id,
                "license": license_name,
                "source": f"https://polyhaven.com/a/{asset_id}",
                "files": [{
                    "local_path": str(asset_file),
                    "md5": hashlib.md5(asset_file.read_bytes()).hexdigest(),
                    "size_bytes": asset_file.stat().st_size,
                }],
            })
    manifest = {"provider": "Poly Haven", "license": license_name, "license_source": "https://polyhaven.com/license", **assets}
    _write(asset_root / "asset-manifest.json", json.dumps(manifest).encode())
    return root


def review_response(candidate_id="candidate-01", reviewer_id="independent-reviewer"):
    scores = {
        "composition": 13, "lighting": 13, "materials_shading": 13,
        "colour": 8, "fog_depth": 8, "camera_lens": 8,
        "reference_fidelity": 8, "asset_authenticity": 8,
        "technical_reproducibility": 4,
    }
    return {
        "candidate_id": candidate_id,
        "reviewer_id": reviewer_id,
        "scores": scores,
        "evidence": {key: "Observed directly in submitted evidence." for key in scores},
        "issues": [],
        "fixes": [],
        "recommendation": "pass",
    }


def test_create_review_packet_copies_stills_scene_and_cc0_provenance(tmp_path):
    candidate = make_candidate(tmp_path / "candidate")
    packet = tmp_path / "packet"
    result = create_review_packet(candidate, packet, "candidate-01", "shot-01")
    assert result["status"] == "pending_manual_review"
    assert result["passed"] is False
    assert result["automated_vision_pass"] is False
    assert all((packet / "candidate-stills" / f"{stage}.png").is_file() for stage in STAGES)
    assert (packet / "scene-bundle" / "scene.py").is_file()
    assert (packet / "scene-bundle" / "shot-plan.json").is_file()
    assert (packet / "provenance" / "asset-manifest.json").is_file()
    assert (packet / "rubric-template.json").is_file()
    assert (packet / "review.json").is_file()
    provenance = json.loads((packet / "provenance" / "asset-files.json").read_text())
    assert len(provenance) >= 6
    assert all(item["sha256"] and (packet / item["packet_path"]).is_file() for item in provenance)


def test_missing_cc0_license_is_automatic_failure(tmp_path):
    candidate = make_candidate(tmp_path / "candidate", license_name="UNKNOWN")
    result = create_review_packet(candidate, tmp_path / "packet", "candidate-01", "shot-01")
    assert result["status"] == "failed"
    assert result["passed"] is False
    assert any("license" in reason.lower() for reason in result["auto_failures"])


def test_placeholder_geometry_is_automatic_failure(tmp_path):
    candidate = make_candidate(tmp_path / "candidate", placeholder_count=1)
    scene = candidate / "stages" / "04-generation" / "shot-01" / "scene.py"
    scene.write_text(scene.read_text() + "\n# BLOCKOUT_ONLY placeholder\n")
    result = create_review_packet(candidate, tmp_path / "packet", "candidate-01", "shot-01")
    assert result["status"] == "failed"
    assert any("placeholder" in reason.lower() for reason in result["auto_failures"])


def test_manual_score_without_automated_vision_cannot_pass(tmp_path):
    candidate = make_candidate(tmp_path / "candidate")
    packet = tmp_path / "packet"
    create_review_packet(candidate, packet, "candidate-01", "shot-01")
    result = record_human_review(packet, review_response())
    assert result["score"] == 83
    assert result["status"] == "vision_blocked"
    assert result["passed"] is False


def test_manual_review_requires_independent_reviewer_and_category_evidence(tmp_path):
    candidate = make_candidate(tmp_path / "candidate")
    packet = tmp_path / "packet"
    create_review_packet(candidate, packet, "candidate-01", "shot-01")
    with pytest.raises(ValueError, match="independent"):
        record_human_review(packet, review_response(reviewer_id="candidate-01"))
    bad = review_response()
    bad["evidence"]["lighting"] = ""
    with pytest.raises(ValueError, match="(?i)evidence"):
        record_human_review(packet, bad)


def test_valid_vision_receipt_plus_manual_score_can_graduate(tmp_path):
    candidate = make_candidate(tmp_path / "candidate")
    packet = tmp_path / "packet"
    created = create_review_packet(candidate, packet, "candidate-01", "shot-01")
    vision = {
        "source": "automated_vision_worker",
        "provider": "freellmapi-local",
        "model": "vision-model",
        "request_id": "vision-call-123",
        "passed": True,
        "images": [{"stage": stage, "sha256": item["sha256"]} for stage, item in created["stills"].items()],
    }
    result = record_human_review(packet, review_response(), vision_receipt=vision)
    assert result["status"] == "graduated"
    assert result["passed"] is True
    assert result["automated_vision_pass"] is True


def test_vision_receipt_must_match_all_five_stills(tmp_path):
    candidate = make_candidate(tmp_path / "candidate")
    packet = tmp_path / "packet"
    created = create_review_packet(candidate, packet, "candidate-01", "shot-01")
    vision = {
        "source": "automated_vision_worker", "provider": "freellmapi-local",
        "model": "vision-model", "request_id": "vision-call-123", "passed": True,
        "images": [{"stage": "base_colour", "sha256": created["stills"]["base_colour"]["sha256"]}],
    }
    with pytest.raises(ValueError, match="all five"):
        record_human_review(packet, review_response(), vision_receipt=vision)
