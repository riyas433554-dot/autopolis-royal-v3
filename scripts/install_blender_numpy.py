#!/usr/bin/env python3
"""Install a NumPy wheel into the exact Python runtime embedded in Blender."""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
from pathlib import Path


def run(command: list[str], timeout: int = 600) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(command, text=True, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, timeout=timeout, check=False)
    if result.returncode:
        raise RuntimeError(f"command failed ({result.returncode}): {' '.join(command)}\n{result.stdout[-5000:]}")
    return result


def install(blender: str, target: Path) -> dict:
    expression = (
        "import bpy,sys; "
        "print('AUTOPOLIS_PYTHON_EXE=' + str(getattr(bpy.app,'binary_path_python',sys.executable))); "
        "print('AUTOPOLIS_PYTHON_VERSION=' + str(sys.version_info.major) + '.' + str(sys.version_info.minor))"
    )
    probe = run([blender, "--background", "--factory-startup", "--python-expr", expression], 120)
    exe_match = re.search(r"AUTOPOLIS_PYTHON_EXE=(.+)", probe.stdout)
    version_match = re.search(r"AUTOPOLIS_PYTHON_VERSION=(\d+\.\d+)", probe.stdout)
    if not exe_match or not version_match:
        raise RuntimeError("Could not discover Blender's embedded Python executable/version:\n" + probe.stdout[-5000:])
    python_exe = Path(exe_match.group(1).strip())
    if not python_exe.is_file():
        raise RuntimeError(f"Blender reported a missing Python executable: {python_exe}")
    target.mkdir(parents=True, exist_ok=True)
    pip = subprocess.run([str(python_exe), "-m", "pip", "--version"], text=True,
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, check=False)
    if pip.returncode:
        run([str(python_exe), "-m", "ensurepip", "--upgrade"], 300)
    run([str(python_exe), "-m", "pip", "install", "--disable-pip-version-check",
         "--no-warn-script-location", "--target", str(target), "numpy==1.26.4"], 600)
    os.environ["PYTHONPATH"] = str(target) + os.pathsep + os.environ.get("PYTHONPATH", "")
    verify = run([blender, "--background", "--factory-startup", "--python-expr",
                  "import numpy; print('AUTOPOLIS_NUMPY_VERSION=' + numpy.__version__)"], 120)
    numpy_match = re.search(r"AUTOPOLIS_NUMPY_VERSION=(\S+)", verify.stdout)
    if not numpy_match:
        raise RuntimeError("Blender still cannot import NumPy:\n" + verify.stdout[-5000:])
    return {"blender_python": str(python_exe), "python_version": version_match.group(1),
            "numpy_version": numpy_match.group(1), "site_packages": str(target)}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--blender", default="blender")
    parser.add_argument("--target", required=True)
    args = parser.parse_args()
    receipt = install(args.blender, Path(args.target).resolve())
    print(json.dumps(receipt, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
