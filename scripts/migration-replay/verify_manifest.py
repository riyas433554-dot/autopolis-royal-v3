#!/usr/bin/env python3
"""Verify the applied-chain source manifest against checked-in SQL files."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST_PATH = ROOT / "supabase/recovery/applied-chain-manifest.json"


def main() -> None:
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    migrations = manifest["migrations"]
    assert manifest["status"] == "recovery_only_not_for_production"
    assert manifest["expected_applied_migration_count"] == 31
    assert len(migrations) == 31
    assert len({m["version"] for m in migrations}) == 31
    assert len({m["name"] for m in migrations}) == 31
    assert [m["version"] for m in migrations] == sorted(m["version"] for m in migrations)

    counts = {"recovered_exact": 0, "main_exact": 0, "main_final_newline_only": 0}
    for migration in migrations:
        path = ROOT / migration["source_path"]
        raw = path.read_bytes()
        normalized = raw

        if migration["source_class"] == "main_final_newline_only":
            assert raw.endswith(b"\n"), f"Expected final newline in {path}"
            normalized = raw[:-1]
        else:
            assert migration["source_class"] in counts, migration["source_class"]

        text = normalized.decode("utf-8")
        assert len(text) == migration["chars"], f"Character count mismatch: {path}"
        assert len(normalized) == migration["bytes"], f"Byte count mismatch: {path}"
        actual_sha = hashlib.sha256(normalized).hexdigest()
        assert actual_sha == migration["sha256"], f"SHA-256 mismatch: {path}"
        counts[migration["source_class"]] += 1
        print(f"PASS {migration['version']} {migration['name']} {actual_sha}")

    assert counts == {
        "recovered_exact": 13,
        "main_exact": 17,
        "main_final_newline_only": 1,
    }, counts
    print("PASS 31 applied migration sources verified")


if __name__ == "__main__":
    main()
