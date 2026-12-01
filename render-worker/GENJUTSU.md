# Autopolis Genjutsu GPU worker

This is a **separate** authenticated ComfyUI bridge, not the existing CPU/web video-render service. It only advertises `genjutsu` when its ComfyUI endpoint, API workflow, bindings, Supabase URL, Autopolis callback URL and shared worker token are configured and ComfyUI responds.

## Bring-up

1. Provision a GPU-capable host with ComfyUI and the audited open-genjutsu / OpenJutsu workflow, required custom nodes and model weights. The workflow and model licenses must permit the intended commercial use.
2. The image bundles the attributed OpenJutsu Wan Animate 14B recast API graph and its exact node bindings (`render-worker/workflows/`). The workflow uses a 14B Wan Animate model, UMT5 text encoder, Wan VAE, CLIP Vision and DWPose preprocessing; model files and custom nodes must be installed separately.
3. The worker checks ComfyUI `/object_info` for graph node classes and available model choices before advertising `genjutsu`. If a node/model is missing, the feature stays disabled. You may replace the workflow and bindings with another inspected API-format graph, but keep the width/height/frame bindings and output node mapped.
4. Build from the repository root with `docker build -f Dockerfile.genjutsu -t autopolis-genjutsu-worker .`. Run the bridge on the same private Docker network as ComfyUI. Mount persistent `/data` for SQLite job state, and mount ComfyUI `input/` and `output/` into the bridge at `GENJUTSU_COMFYUI_INPUT_DIR` and `GENJUTSU_COMFYUI_OUTPUT_DIR`. Both services must see the same directories.
5. Set `MEDIA_TOOL_WORKER_URL` to this bridge's HTTPS endpoint and set the same high-entropy `MEDIA_TOOL_WORKER_TOKEN` on Autopolis and the bridge. Do not expose ComfyUI publicly; bind it to loopback/private networking.
6. Apply the two private-media bucket migrations only through the approved database deployment process. Do not change R2 or PayPal settings for this bridge.

## Security and execution

- Every input path must be under the exact company/task namespace. At job pickup, the worker asks the owner API for short-lived Supabase signed URLs; those URLs are validated against the configured Supabase host.
- The SQLite queue stores only object paths, never signed download tokens. Downloads reject redirects, enforce MIME/extension and byte limits, and are written to a temporary isolated directory.
- ComfyUI receives unique per-job input filenames in a task-specific subfolder. Workflow node bindings are checked before submission. The worker requires shared input/output directories and deletes the job's source inputs and generated Comfy output after it has copied the final MP4 to private storage.
- The worker polls ComfyUI history, retrieves a real video output, omits source audio by default (explicit [KEEP-SOURCE-AUDIO] only with owner rights), re-encodes H.264 MP4, runs ffprobe QC and uploads to the private output bucket.
- Worker status includes task/company IDs, artifact hash, size, ffprobe metadata, workflow hash and Comfy prompt ID. A queued job is never a completed render.
- The worker normalizes driving footage to 16fps and a pose-input canvas, then binds the graph to 1920×1080 landscape or 1080×1920 portrait at up to 77 frames. This is a single-window recast of up to 4.8 seconds; longer clips are rejected rather than silently truncated.
- The current graph accepts one reference input: an image directly, or a reference video (<=15 seconds) converted to a midpoint still. It does not blend multiple reference clips in one render.
- The production gate requires native generated resolution with a 1080px short edge and 1440px long edge, at least 90% source duration coverage, audio completion (explicitly authorized source audio or owner-requested silent deliverable); otherwise production_ready=false, and <=100MB output. Coverage bypass is allowed only when the request begins with the explicit `[PREVIEW-ONLY]` marker; such a render is marked `preview_only` and `production_ready=false.
- No paid provider keys are used by this bridge. Open-weight models still require substantial GPU VRAM, storage, power and model/license review. This code does not provision GPU hardware or download model weights. The output bucket allows 100MB, but Supabase account-level upload limits may be lower (some plans cap at 50MB); the worker will fail rather than lower CRF/quality to squeeze the file under a smaller plan limit.

## Environment

Copy `genjutsu-worker.env.example` and replace the endpoint/secret placeholders. The bundled OpenJutsu graph is Apache-2.0; attribution and full license are in `render-worker/workflows/openjutsu-NOTICE.txt` and `render-worker/workflows/LICENSE`. Model weights, training data and custom nodes have separate licenses. The 14B model at native 1080p requires substantial VRAM and may OOM on smaller GPUs. No render has yet been benchmarked on the owner's GPU; capability checks verify node classes and available model choices but do not guarantee a successful render.
