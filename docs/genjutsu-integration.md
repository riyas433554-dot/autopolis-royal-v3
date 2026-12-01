# OpenJutsu / Genjutsu recast integration

This is an optional motion-recast stage alongside the existing Blender, Godot, VFX/CGI, FFmpeg, voice and SFX routes. It does not replace those systems.

## Implemented in this draft branch

- Guarded `genjutsu_recast` company media-tool action and worker capability/job contract.
- Owner task-runner UI for private reference media upload.
- Private Supabase input and output buckets; owner upload grants and worker-only output/input signing endpoints.
- Task/company path validation and actual stored MIME/size validation.
- Worker queue stores only private object paths. Signed source URLs are requested just-in-time when the GPU worker starts a job; URLs are not persisted in the worker job payload.
- Separate `Dockerfile.genjutsu` and `render-worker/genjutsu_bridge.py` ComfyUI bridge.
- Bundled OpenJutsu Wan Animate 14B workflow with Apache-2.0 attribution/license.
- Readiness checks for ComfyUI, required node classes and model choices; feature stays disabled if prerequisites are missing.
- Source normalization, native 1080p output binding, rights-aware audio policy, ffprobe QC, output hash and strict artifact receipt.
- Output signed URLs are refreshed on status polling and are not persisted in the worker SQLite result.

## Reference upload

In City Operations → Tasks, choose a company task. The task runner accepts 1–10 videos (MP4/MOV/WebM, maximum 50 MB each) and up to 5 images (PNG/JPEG/WebP, maximum 10 MB each). Upload the intended driving clip first; uploads are stored sequentially and the earliest video is treated as the driving candidate. Reference videos must be <=15 seconds; the driving clip must be <=4.8 seconds for this single-window workflow. Uploads go directly through short-lived signed URLs into the private `autopolis-company-media` bucket.

The bundled OpenJutsu workflow currently binds one reference only. The agent must call `list_company_media`, use upload timestamps/filenames to choose one driving video and one reference image/video, and use exact returned paths—never invent paths. A reference video is converted to a midpoint still before ComfyUI.

## Current worker contract

- Autopolis dispatch sends task/company IDs, action, prompt, and private object paths only.
- The GPU bridge calls `POST /api/company-media-input` with its worker token at job pickup. That endpoint verifies task/company ownership and issues 30-minute signed URLs from the private bucket.
- Worker downloads reject redirects, validate the configured Supabase HTTPS origin, enforce MIME/size/path limits and use a temporary isolated workspace.
- ComfyUI must share its input/output folders with the bridge so job-specific source files and generated intermediates can be deleted after the final MP4 is stored.
- The worker uploads final MP4 to private `autopolis-company-media-output` via a signed upload grant. The API checks stored size and returns a private signed download URL.
- Successful Genjutsu status is accepted only with a verified artifact receipt whose SHA-256 and size match the returned artifact.

## Bundled workflow and quality gates

Workflow source: [SydFloyd/openjutsu](https://github.com/SydFloyd/openjutsu), `workflows/recast_wan22_animate.json`. The workflow and its Apache-2.0 license are included under `render-worker/workflows/`. Model weights, custom nodes and training data have separate terms; review them before commercial use.

The bundled Wan Animate 14B workflow is a **single 77-frame window**:
- source clip: 1–4.8 seconds; longer clips are rejected, not silently trimmed
- normalized pose input: 16fps
- output orientation: 1920×1080 landscape or 1080×1920 portrait, using 16-aligned native model dimensions and a small final crop
- one reference image
- original source audio restored only with explicit owner authorization
- final MP4 <=100 MB

Visual recast-ready requires native generated resolution (no fake upscaling), at least 1080px short edge / 1440px long edge, >=90% source duration coverage and a verified private artifact. Full production-ready additionally requires audio completion: explicitly authorized source audio or an owner-requested silent deliverable. Otherwise the receipt is a visual pass with production_ready=false; route SFX/voice/edit finishing separately. Only a request beginning with `[PREVIEW-ONLY]` may bypass full coverage; that receipt is marked `production_ready=false`.

The 14B model at native 1080p can require substantial VRAM and may OOM. No render has been benchmarked on the owner's GPU yet. The output bucket allows 100 MB, but Supabase account-level upload limits may be lower; the worker fails rather than reducing quality to fit.

## Dedicated GPU worker setup

1. Install ComfyUI on a GPU-capable host with the bundled workflow's required custom nodes and exact model files.
2. Share ComfyUI `input/` and `output/` directories with the bridge container.
3. Build from repository root: `docker build -f Dockerfile.genjutsu -t autopolis-genjutsu-worker .`.
4. Configure `render-worker/genjutsu-worker.env.example`; set a private ComfyUI network address, persistent `/data`, shared input/output paths, Supabase URL, Autopolis API URL, and the same high-entropy `MEDIA_TOOL_WORKER_TOKEN` on both services.
5. Set Autopolis `MEDIA_TOOL_WORKER_URL` to the bridge's HTTPS endpoint only after ComfyUI readiness checks pass.

No GPU host has been provisioned, no production secrets or Render settings have been changed, no private-media migration has been applied, and no real render has been claimed.

## Scope protection

- PR #55 remains Draft and targets the media-tooling feature branch, not `main`.
- R2 and PayPal remain paused and untouched.
- No merge, production deployment, paid provider key, model purchase or external publication is performed by this code change.
