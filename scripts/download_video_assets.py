#!/usr/bin/env python3
"""Download verified CC0 Poly Haven assets and write an auditable manifest."""
from __future__ import annotations
import hashlib
import json
from pathlib import Path, PurePosixPath
from urllib.parse import urlparse
from urllib.request import Request, urlopen

API_ROOT = "https://api.polyhaven.com"
USER_AGENT = "AutopolisRoyalVideoFactory/1.0 (https://github.com/riyas433554-dot/autopolis-royal-v3)"
LICENSE = "CC0-1.0"
LICENSE_URL = "https://polyhaven.com/license"
ASSET_SPECS = (
    ("modular_urban_apartments_facade", "model", "gltf", ".gltf"),
    ("street_lamp_01", "model", "gltf", ".gltf"),
    ("covered_car", "model", "gltf", ".gltf"),
    ("sunset_jhbcentral", "hdri", "hdri", ".hdr"),
    ("aerial_asphalt_01", "texture", "blend", ".blend"),
    ("concrete_brick_wall_001", "texture", "blend", ".blend"),
)
RESOLUTION_PREFERENCE = ("1k", "2k", "4k", "8k", "16k", "24k")


def safe_relative_path(value):
    raw = str(value).replace("\\", "/")
    path = PurePosixPath(raw)
    if path.is_absolute() or not path.parts or any(part in ("", ".", "..") for part in path.parts):
        raise ValueError("unsafe asset-relative path: " + raw)
    if ":" in path.parts[0]:
        raise ValueError("drive-qualified asset path is not allowed")
    return Path(*path.parts)


def _walk_file_records(tree, prefix=()):
    if isinstance(tree, dict):
        if isinstance(tree.get("url"), str):
            yield prefix, tree
            return
        for key, value in tree.items():
            if key != "include":
                yield from _walk_file_records(value, prefix + (str(key),))


def select_file_record(file_tree, required_key, extension):
    candidates = []
    for path, record in _walk_file_records(file_tree):
        url_path = urlparse(record["url"]).path.lower()
        if required_key.lower() not in tuple(part.lower() for part in path):
            continue
        if not url_path.endswith(extension.lower()):
            continue
        resolution = next((part.lower() for part in path if part.lower() in RESOLUTION_PREFERENCE), None)
        if resolution is not None:
            candidates.append((RESOLUTION_PREFERENCE.index(resolution), path, record))
    if not candidates:
        raise RuntimeError(f"No {extension} asset file at a supported resolution for key {required_key}")
    candidates.sort(key=lambda item: (item[0], int(item[2].get("size", 0) or 0)))
    _, path, record = candidates[0]
    return path, record


def partition_includes(include):
    safe = {}
    rejected = []
    for relative, record in (include or {}).items():
        try:
            path = safe_relative_path(relative)
        except ValueError:
            rejected.append(str(relative))
            continue
        if not isinstance(record, dict) or not isinstance(record.get("url"), str):
            rejected.append(str(relative))
            continue
        safe[path.as_posix()] = record
    return safe, rejected


def build_provenance(asset_id, info, url, file_record, local_path):
    authors = info.get("authors") or {}
    author = "; ".join(f"{name}: {role}" for name, role in authors.items()) or "Not supplied by API"
    return {
        "asset_id": asset_id, "name": info.get("name", asset_id), "author": author,
        "license": LICENSE, "license_source": LICENSE_URL,
        "source": f"https://polyhaven.com/a/{asset_id}", "download_url": url,
        "md5": file_record.get("md5"), "size_bytes": file_record.get("size"),
        "local_path": str(local_path),
    }


def _request(url, opener=urlopen, timeout=60):
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.hostname not in {"api.polyhaven.com", "dl.polyhaven.org"}:
        raise ValueError("refusing non-Poly Haven HTTPS URL: " + url)
    req = Request(url, headers={"User-Agent": USER_AGENT})
    return opener(req, timeout=timeout)


def fetch_json(url, opener=urlopen):
    with _request(url, opener=opener) as response:
        return json.loads(response.read().decode("utf-8"))


def _download_record(record, destination, opener=urlopen):
    destination.parent.mkdir(parents=True, exist_ok=True)
    with _request(record["url"], opener=opener, timeout=180) as response:
        payload = response.read()
    expected = record.get("md5")
    if expected and hashlib.md5(payload).hexdigest().lower() != expected.lower():
        raise RuntimeError("MD5 mismatch for " + record["url"])
    destination.write_bytes(payload)
    if not destination.is_file() or destination.stat().st_size == 0:
        raise RuntimeError("empty asset download: " + str(destination))
    if record.get("size") and destination.stat().st_size != int(record["size"]):
        raise RuntimeError("size mismatch for " + record["url"])
    return destination


def download_asset(asset_id, kind, file_key, extension, root, opener=urlopen):
    info = fetch_json(f"{API_ROOT}/info/{asset_id}", opener=opener)
    expected_type = {"hdri": 0, "texture": 1, "model": 2}[kind]
    if info.get("type") != expected_type:
        raise RuntimeError(f"Poly Haven type mismatch for {asset_id}: {info.get('type')}")
    files = fetch_json(f"{API_ROOT}/files/{asset_id}", opener=opener)
    path, record = select_file_record(files, file_key, extension)
    asset_dir = Path(root) / asset_id
    asset_dir.mkdir(parents=True, exist_ok=True)
    filename = Path(urlparse(record["url"]).path).name
    if not filename:
        raise RuntimeError("Poly Haven file URL has no filename for " + asset_id)
    entrypoint = _download_record(record, asset_dir / filename, opener=opener)
    included, rejected = partition_includes(record.get("include", {}))
    if rejected:
        raise RuntimeError(f"Unsafe or malformed dependency paths for {asset_id}: {rejected}")
    downloaded = [build_provenance(asset_id, info, record["url"], record, entrypoint)]
    for relative, include_record in included.items():
        target = _download_record(include_record, asset_dir / safe_relative_path(relative), opener=opener)
        downloaded.append(build_provenance(asset_id, info, include_record["url"], include_record, target))
    return {
        "id": asset_id, "kind": kind, "name": info.get("name", asset_id),
        "author": downloaded[0]["author"], "license": LICENSE,
        "source": f"https://polyhaven.com/a/{asset_id}",
        "selected_resolution": next((x for x in path if x in RESOLUTION_PREFERENCE), None),
        "entrypoint": str(entrypoint.resolve()), "files": downloaded,
        "metadata_dimensions": info.get("dimensions"), "polycount": info.get("polycount"),
    }


def prepare_assets(output_dir, opener=urlopen):
    root = Path(output_dir).resolve()
    root.mkdir(parents=True, exist_ok=True)
    manifest = {"provider": "Poly Haven", "license": LICENSE, "license_source": LICENSE_URL,
                "api_user_agent": USER_AGENT, "models": [], "hdris": [], "textures": []}
    for asset_id, kind, file_key, extension in ASSET_SPECS:
        asset = download_asset(asset_id, kind, file_key, extension, root, opener=opener)
        manifest[{"model": "models", "hdri": "hdris", "texture": "textures"}[kind]].append(asset)
    required = {x["id"] for x in manifest["models"]}
    if required != {"modular_urban_apartments_facade", "street_lamp_01", "covered_car"}:
        raise RuntimeError("required architectural/prop model set is incomplete")
    if len(manifest["hdris"]) != 1 or len(manifest["textures"]) != 2:
        raise RuntimeError("required HDRI/texture set is incomplete")
    manifest_path = root / "asset-manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return manifest_path
