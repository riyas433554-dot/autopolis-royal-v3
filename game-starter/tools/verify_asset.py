"""Verify the generated GLB container, animation, preview and provenance manifest."""
import json
import struct
import sys
from pathlib import Path

root = Path(sys.argv[1])
glb = (root / "collectible.glb").read_bytes()
assert glb[:4] == b"glTF", "GLB magic header missing"
version, declared_length = struct.unpack_from("<II", glb, 4)
assert version == 2, f"expected glTF 2.0, got {version}"
assert declared_length == len(glb), "GLB declared length does not match file size"
chunk_length, chunk_type = struct.unpack_from("<II", glb, 12)
assert chunk_type == 0x4E4F534A, "first GLB chunk must be JSON"
document = json.loads(glb[20:20 + chunk_length].decode("utf-8").rstrip(" \t\r\n\0"))
assert document.get("meshes"), "GLB must contain mesh geometry"
assert document.get("animations"), "GLB must contain animation data"
preview = (root / "collectible_preview.png").read_bytes()
assert preview.startswith(b"\x89PNG\r\n\x1a\n"), "preview must be a PNG"
manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
assert manifest["license"] == "CC0-1.0"
assert manifest["external_assets"] == []
assert manifest["polygon_count"] > 0
assert manifest["sha256"]
print(json.dumps({
    "glb_bytes": len(glb),
    "mesh_count": len(document["meshes"]),
    "animation_count": len(document["animations"]),
    "preview_bytes": len(preview),
    "polygon_count": manifest["polygon_count"],
    "license": manifest["license"],
    "sha256": manifest["sha256"],
}, indent=2))
