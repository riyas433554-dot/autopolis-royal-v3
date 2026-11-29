# Media toolchain smoke runner

This workflow runs a bounded, disposable CI smoke test on a GitHub-hosted Ubuntu runner:
- Godot 4.4.1 headless project import and script/scene-tree execution.
- Blender background scene creation and one small Eevee render.
- FFmpeg H.264 encode plus a simple compositing filter; ffprobe validates the output.
- Uploads tool-version and SHA-256 receipts as a CI artifact.

This is **not** a persistent production worker and does not process company task payloads. GitHub-hosted runner disk is temporary; this workflow proves the tools execute in CI only. It does not install tools on Render or enable production media jobs.
