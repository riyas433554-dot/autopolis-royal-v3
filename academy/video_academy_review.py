#!/usr/bin/env python3
"""Create a human-review packet; human score alone can never graduate a candidate."""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import shutil
from datetime import datetime, timezone
from pathlib import Path

STAGES = ("base_colour", "shading", "lights", "fog", "post")
PASS_SCORE = 70
RUBRIC = {
    "composition": {"max": 15, "description": "Subject hierarchy, framing, leading lines, depth and negative space."},
    "lighting": {"max": 15, "description": "Motivated key/fill/rim, readable shadows and controlled highlights."},
    "materials_shading": {"max": 15, "description": "Plausible materials, texture maps, roughness and shading quality."},
    "colour": {"max": 10, "description": "Palette, contrast, colour harmony and reference alignment."},
    "fog_depth": {"max": 10, "description": "Real volumetric depth, atmosphere and visible light interaction."},
    "camera_lens": {"max": 10, "description": "Lens choice, camera height/angle, perspective and framing."},
    "reference_fidelity": {"max": 10, "description": "Visible correspondence to the supplied reference and brief."},
    "asset_authenticity": {"max": 10, "description": "Authentic sourced assets, complete CC0 provenance and no placeholders."},
    "technical_reproducibility": {"max": 5, "description": "Reproducible scene source, shot plan, asset manifest and QC receipt."},
}
PLACEHOLDER_MARKERS = ("BLOCKOUT_ONLY", "placeholder", "proxy", "temp_geo", "brick alley facade", "parked car body")


def _read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _sha256(path: Path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _asset_source_path(candidate_root: Path, asset_id: str, file_record: dict):
    raw = file_record.get("local_path")
    if raw:
        direct = Path(raw)
        if direct.is_file():
            return direct
        parts = list(direct.parts)
        if asset_id in parts:
            relative = Path(*parts[parts.index(asset_id) + 1 :])
            fallback = candidate_root / "assets" / "polyhaven" / asset_id / relative
            if fallback.is_file():
                return fallback
    name = Path(raw).name if raw else ""
    if name:
        fallback = candidate_root / "assets" / "polyhaven" / asset_id / name
        if fallback.is_file():
            return fallback
    return None


def _copy_asset_provenance(candidate_root: Path, packet_root: Path, manifest_path: Path, failures: list):
    if not manifest_path.is_file():
        failures.append("Missing Poly Haven asset-manifest.json.")
        return {"provider": "unknown", "license": None, "models": [], "hdris": [], "textures": []}, []
    source = _read_json(manifest_path)
    if source.get("license") != "CC0-1.0":
        failures.append("Missing or invalid top-level CC0-1.0 license.")
    if not str(source.get("license_source") or "").startswith("https://"):
        failures.append("Missing HTTPS license evidence URL.")
    output = copy.deepcopy(source)
    file_receipts = []
    destination_root = packet_root / "provenance" / "assets"
    for group_name, minimum in (("models", 3), ("hdris", 1), ("textures", 2)):
        assets = output.get(group_name)
        if not isinstance(assets, list) or len(assets) < minimum:
            failures.append("Missing required " + group_name + " assets (minimum " + str(minimum) + ").")
            continue
        for asset in assets:
            asset_id = str(asset.get("id") or "")
            if not asset_id or asset.get("license", source.get("license")) != "CC0-1.0":
                failures.append("Asset has missing ID or non-CC0 license: " + (asset_id or "unknown"))
            if not str(asset.get("source") or "").startswith("https://"):
                failures.append("Asset source URL missing: " + (asset_id or "unknown"))
            files = asset.get("files") or []
            if not files:
                failures.append("Asset has no file provenance records: " + (asset_id or "unknown"))
            for record in files:
                original = _asset_source_path(candidate_root, asset_id, record)
                if original is None:
                    failures.append("Asset file missing: " + asset_id + "/" + Path(str(record.get("local_path") or "unknown")).name)
                    continue
                expected_md5 = record.get("md5")
                md5 = hashlib.md5(original.read_bytes()).hexdigest()
                if expected_md5 and md5.lower() != str(expected_md5).lower():
                    failures.append("Asset MD5 mismatch: " + asset_id + "/" + original.name)
                asset_root = candidate_root / "assets" / "polyhaven"
                try:
                    relative = original.relative_to(asset_root)
                except ValueError:
                    relative = Path(asset_id) / original.name
                destination = destination_root / relative
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(original, destination)
                if destination.stat().st_size == 0:
                    failures.append("Empty asset file: " + asset_id + "/" + original.name)
                    continue
                sha = _sha256(destination)
                record["packet_path"] = str(destination.relative_to(packet_root))
                record["sha256"] = sha
                record["bytes"] = destination.stat().st_size
                record.pop("local_path", None)
                file_receipts.append({
                    "asset_id": asset_id, "source": asset.get("source"),
                    "license": asset.get("license", source.get("license")),
                    "packet_path": record["packet_path"], "sha256": sha, "bytes": destination.stat().st_size,
                })
            entrypoint = asset.get("entrypoint")
            if entrypoint:
                asset["entrypoint_packet_path"] = next(
                    (r["packet_path"] for r in asset.get("files", []) if Path(str(r.get("packet_path", ""))).name == Path(entrypoint).name),
                    None,
                )
            asset.pop("entrypoint", None)
    return output, file_receipts


def _copy_if_file(source: Path, destination: Path, failures: list, label: str):
    if not source.is_file():
        failures.append("Missing " + label + ": " + str(source))
        return False
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, destination)
    return True


def create_review_packet(candidate_dir, output_dir, candidate_id, shot_id):
    candidate_root = Path(candidate_dir).resolve()
    packet_root = Path(output_dir).resolve()
    if packet_root.exists() and any(packet_root.iterdir()):
        raise ValueError("Review packet output directory must be empty or absent.")
    packet_root.mkdir(parents=True, exist_ok=True)
    failures = []
    shot_root = candidate_root / "stages" / "04-generation" / shot_id
    scene_source = shot_root / "scene.py"
    if _copy_if_file(scene_source, packet_root / "scene-bundle" / "scene.py", failures, "scene.py"):
        source = (packet_root / "scene-bundle" / "scene.py").read_text(encoding="utf-8").lower()
        if any(marker.lower() in source for marker in PLACEHOLDER_MARKERS):
            failures.append("Placeholder/blockout geometry detected in scene source.")
    shot_plans = sorted(candidate_root.rglob("shot-plan.json"))
    if shot_plans:
        _copy_if_file(shot_plans[0], packet_root / "scene-bundle" / "shot-plan.json", failures, "shot-plan.json")
    else:
        failures.append("Missing shot-plan.json.")
    for name in ("task-records.json", "final-receipt.json"):
        _copy_if_file(candidate_root / name, packet_root / "scene-bundle" / name, failures, name)
    llm_review = shot_root / "review.json"
    if _copy_if_file(llm_review, packet_root / "scene-bundle" / "llm-review.json", failures, "LLM review.json"):
        try:
            llm_record = _read_json(llm_review)
            if llm_record.get("approved") is not True or llm_record.get("review_status") != "llm_approved":
                failures.append("Independent LLM visual review is not approved.")
        except Exception as exc:
            failures.append("Invalid LLM review.json: " + str(exc))
    loops = shot_root / "review-loops"
    if loops.is_dir():
        shutil.copytree(loops, packet_root / "scene-bundle" / "review-loops", dirs_exist_ok=True)

    stills = {}
    for stage in STAGES:
        source = shot_root / "reference-steps" / (stage + ".png")
        destination = packet_root / "candidate-stills" / (stage + ".png")
        if _copy_if_file(source, destination, failures, stage + " still"):
            stills[stage] = {"path": str(destination.relative_to(packet_root)), "sha256": _sha256(destination), "bytes": destination.stat().st_size}
    if len(stills) != len(STAGES):
        failures.append("All five progressive stills are mandatory.")

    manifest_path = candidate_root / "assets" / "polyhaven" / "asset-manifest.json"
    manifest, asset_files = _copy_asset_provenance(candidate_root, packet_root, manifest_path, failures)
    provenance_dir = packet_root / "provenance"
    provenance_dir.mkdir(parents=True, exist_ok=True)
    (provenance_dir / "asset-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    (provenance_dir / "asset-files.json").write_text(json.dumps(asset_files, indent=2) + "\n", encoding="utf-8")

    task_path = candidate_root / "task-records.json"
    if task_path.is_file():
        try:
            tasks = _read_json(task_path)
            stage4 = tasks[3]
            qc = stage4.get("qc_result") or {}
            if qc.get("placeholder_building_boxes", 1) != 0:
                failures.append("Pipeline QC reports placeholder building geometry.")
            if qc.get("asset_manifest_valid") is not True:
                failures.append("Pipeline QC did not verify the asset manifest.")
            if qc.get("review_json_count", 0) < 1 or qc.get("review_pending_shots", 1) != 0:
                failures.append("Pipeline LLM review evidence is missing or pending.")
        except Exception as exc:
            failures.append("Invalid task-records.json Stage 4 QC: " + str(exc))
    receipt_path = candidate_root / "final-receipt.json"
    if receipt_path.is_file():
        try:
            receipt = _read_json(receipt_path)
            if receipt.get("status") != "passed" or receipt.get("uploaded") is not False:
                failures.append("Pipeline receipt must be passed and draft-only (uploaded=false).")
        except Exception as exc:
            failures.append("Invalid final-receipt.json: " + str(exc))

    rubric_template = {
        "pass_threshold": PASS_SCORE,
        "categories": {key: {**value, "score": None, "evidence": ""} for key, value in RUBRIC.items()},
        "issues": [], "fixes": [], "recommendation": None,
        "instruction": "Reviewer must inspect actual still images, scene source and asset provenance; a still alone cannot prove reproducibility or licensing.",
    }
    (packet_root / "rubric-template.json").write_text(json.dumps(rubric_template, indent=2) + "\n", encoding="utf-8")
    status = "failed" if failures else "pending_manual_review"
    packet = {
        "schema_version": 1, "candidate_id": candidate_id, "shot_id": shot_id,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "status": status, "passed": False, "auto_failures": failures,
        "stills": stills, "asset_file_count": len(asset_files),
        "automated_vision_pass": False, "manual_review_status": "pending",
        "packet_path": str(packet_root),
    }
    (packet_root / "packet.json").write_text(json.dumps(packet, indent=2) + "\n", encoding="utf-8")
    review = {
        "candidate_id": candidate_id, "shot_id": shot_id, "status": status,
        "passed": False, "score": None, "auto_failures": failures,
        "human_review": None, "automated_vision": {"status": "not_run", "passed": False},
    }
    (packet_root / "review.json").write_text(json.dumps(review, indent=2) + "\n", encoding="utf-8")
    return packet


def _validate_vision_receipt(receipt, stills):
    if not isinstance(receipt, dict) or receipt.get("source") != "automated_vision_worker":
        raise ValueError("Vision receipt must come from automated_vision_worker.")
    for key in ("provider", "model", "request_id"):
        if not str(receipt.get(key) or "").strip():
            raise ValueError("Vision receipt missing " + key + ".")
    if receipt.get("passed") is not True:
        return False
    images = receipt.get("images") or []
    by_stage = {item.get("stage"): item.get("sha256") for item in images if isinstance(item, dict)}
    if set(by_stage) != set(STAGES):
        raise ValueError("Vision receipt must include all five stage images.")
    for stage in STAGES:
        if by_stage[stage] != stills[stage]["sha256"]:
            raise ValueError("Vision receipt image hash mismatch for " + stage + ".")
    return True


def record_human_review(packet_dir, response, vision_receipt=None):
    packet_root = Path(packet_dir).resolve()
    packet = _read_json(packet_root / "packet.json")
    review = _read_json(packet_root / "review.json")
    if packet.get("status") == "failed" or packet.get("auto_failures"):
        raise ValueError("Automatic failure cannot be overridden by a human score.")
    if response.get("candidate_id") != packet.get("candidate_id"):
        raise ValueError("Review candidate_id does not match packet.")
    reviewer_id = str(response.get("reviewer_id") or "").strip()
    if not reviewer_id or reviewer_id == packet.get("candidate_id"):
        raise ValueError("An independent reviewer is required.")
    scores = response.get("scores") or {}
    evidence = response.get("evidence") or {}
    if set(scores) != set(RUBRIC):
        raise ValueError("Every rubric category must have a score.")
    total = 0
    for key, rule in RUBRIC.items():
        value = scores[key]
        if not isinstance(value, int) or value < 0 or value > rule["max"]:
            raise ValueError("Invalid score for " + key + ".")
        if not str(evidence.get(key) or "").strip():
            raise ValueError("Evidence is required for " + key + ".")
        total += value
    recommendation = response.get("recommendation")
    if recommendation not in ("pass", "fail"):
        raise ValueError("Reviewer recommendation must be pass or fail.")
    human = {
        "reviewer_id": reviewer_id,
        "reviewed_at": datetime.now(timezone.utc).isoformat(),
        "scores": scores, "evidence": evidence, "total_score": total,
        "issues": response.get("issues") or [], "fixes": response.get("fixes") or [],
        "recommendation": recommendation,
    }
    review["human_review"] = human
    review["score"] = total
    review["manual_review_status"] = "complete"
    if total < PASS_SCORE or recommendation != "pass":
        status = "failed"
        vision_pass = False
    elif vision_receipt is None:
        status = "vision_blocked"
        vision_pass = False
    else:
        vision_pass = _validate_vision_receipt(vision_receipt, packet.get("stills") or {})
        status = "graduated" if vision_pass else "failed"
        (packet_root / "vision-receipt.json").write_text(json.dumps(vision_receipt, indent=2) + "\n", encoding="utf-8")
    review["automated_vision_pass"] = vision_pass
    review["automated_vision"] = {
        "status": "passed" if vision_pass else ("blocked" if vision_receipt is None else "failed"),
        "passed": vision_pass,
        "provider": (vision_receipt or {}).get("provider"),
        "model": (vision_receipt or {}).get("model"),
        "request_id": (vision_receipt or {}).get("request_id"),
    }
    review["status"] = status
    review["passed"] = status == "graduated"
    packet["status"] = status
    packet["passed"] = status == "graduated"
    packet["manual_review_status"] = "complete"
    packet["automated_vision_pass"] = vision_pass
    packet["score"] = total
    (packet_root / "review.json").write_text(json.dumps(review, indent=2) + "\n", encoding="utf-8")
    (packet_root / "packet.json").write_text(json.dumps(packet, indent=2) + "\n", encoding="utf-8")
    return review


def main():
    parser = argparse.ArgumentParser(description="Create/record a Video Academy practical exam review packet.")
    sub = parser.add_subparsers(dest="command", required=True)
    create = sub.add_parser("create")
    create.add_argument("--candidate-dir", required=True)
    create.add_argument("--output", required=True)
    create.add_argument("--candidate-id", required=True)
    create.add_argument("--shot-id", default="shot-01")
    record = sub.add_parser("record")
    record.add_argument("--packet", required=True)
    record.add_argument("--review-response", required=True)
    record.add_argument("--vision-receipt")
    args = parser.parse_args()
    if args.command == "create":
        result = create_review_packet(args.candidate_dir, args.output, args.candidate_id, args.shot_id)
    else:
        vision = _read_json(Path(args.vision_receipt)) if args.vision_receipt else None
        result = record_human_review(args.packet, _read_json(Path(args.review_response)), vision)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
