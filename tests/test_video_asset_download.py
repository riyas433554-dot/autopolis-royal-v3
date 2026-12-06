from pathlib import Path
import sys
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import download_video_assets as assets


def test_safe_relative_path_rejects_traversal_and_absolute_paths():
    with pytest.raises(ValueError):
        assets.safe_relative_path("../escape.png")
    with pytest.raises(ValueError):
        assets.safe_relative_path("/tmp/escape.png")


def test_safe_relative_path_preserves_nested_asset_paths():
    assert assets.safe_relative_path("textures/brick_diff_1k.jpg") == Path("textures/brick_diff_1k.jpg")


def test_select_file_record_prefers_smallest_supported_resolution():
    tree = {
        "gltf": {
            "4k": {"gltf": {"url": "https://cdn.example/model_4k.gltf", "size": 400}},
            "1k": {"gltf": {"url": "https://cdn.example/model_1k.gltf", "size": 100}},
            "2k": {"gltf": {"url": "https://cdn.example/model_2k.gltf", "size": 200}},
        }
    }
    path, record = assets.select_file_record(tree, "gltf", ".gltf")
    assert path == ("gltf", "1k", "gltf")
    assert record["size"] == 100


def test_select_file_record_rejects_missing_required_format():
    with pytest.raises(RuntimeError, match="No .gltf asset file"):
        assets.select_file_record({"blend": {"1k": {"blend": {"url": "https://x/a.blend"}}}}, "gltf", ".gltf")


def test_include_paths_are_kept_relative_and_reject_traversal():
    include = {
        "textures/base color.jpg": {"url": "https://cdn.example/base.jpg", "size": 12},
        "../outside.png": {"url": "https://cdn.example/outside.png", "size": 10},
    }
    safe, rejected = assets.partition_includes(include)
    assert list(safe) == ["textures/base color.jpg"]
    assert rejected == ["../outside.png"]


def test_provenance_record_contains_cc0_source_and_checksum():
    record = assets.build_provenance(
        "street_lamp_01",
        {"name": "Street Lamp 01", "authors": {"Josh Dean": "All"}},
        "https://cdn.example/lamp.gltf",
        {"md5": "abc123", "size": 42},
        "assets/street_lamp_01/lamp.gltf",
    )
    assert record["license"] == "CC0-1.0"
    assert record["author"] == "Josh Dean: All"
    assert record["md5"] == "abc123"
    assert record["local_path"] == "assets/street_lamp_01/lamp.gltf"
