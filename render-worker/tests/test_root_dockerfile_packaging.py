from pathlib import Path


def test_root_worker_dockerfile_copies_provider_router_module():
    dockerfile = Path(__file__).resolve().parents[2] / "Dockerfile"
    instructions = dockerfile.read_text(encoding="utf-8")

    assert "COPY render-worker/provider_router.py ./provider_router.py" in instructions
