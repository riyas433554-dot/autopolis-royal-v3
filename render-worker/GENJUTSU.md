# Autopolis Genjutsu GPU worker

This is a **separate** authenticated ComfyUI bridge, not the existing CPU/web video-render service. It only advertises `genjutsu` when its ComfyUI endpoint, API workflow, bindings, Supabase URL, Autopolis callback URL and shared worker token are configured and ComfyUI responds.

## Bring-up

1. Provision a GPU-capable host with ComfyUI and the audited open-genjutsu / OpenJutsu workflow, required custom nodes and model weights. The workflow and model licenses must permit the intended commercial use.
2. Export the workflow in ComfyUI **API format** and inspect the graph. Put it at `GENJUTSU_WORKFLOW_PATH`.
3. Configure `GENJUTSU_BINDINGS_JSON` with the actual node IDs and input names for the driving video, every reference image, optional prompt/seed, and the SaveVideo output node. The example values are deliberately placeholders and will not run as-is.
4. Run the bridge container using `Dockerfile.genjutsu`. Mount persistent `/data` for SQLite job state and workflow JSON, and mount the ComfyUI `input/` and `output/` directories into the bridge at the paths configured by `GENJUTSU_COMFYUI_INPUT_DIR` and `GENJUTSU_COMFYUI_OUTPUT_DIR`. Both services must see the same directories.
5. Set `MEDIA_TOOL_WORKER_URL` to this bridge's HTTPS endpoint and set the same high-entropy `MEDIA_TOOL_WORKER_TOKEN` on Autopolis and the bridge. Do not expose ComfyUI publicly; bind it to loopback/private networking.
6. Apply the two private-media bucket migrations only through the approved database deployment process. Do not change R2 or PayPal settings for this bridge.

## Security and execution

- Every input path must be under the exact company/task namespace and map to a short-lived Supabase signed URL on the configured Supabase host.
- Downloads reject redirects, enforce MIME/extension and byte limits, and are written to a temporary isolated directory.
- ComfyUI receives unique per-job input filenames in a task-specific subfolder. Workflow node bindings are checked before submission. The worker requires shared input/output directories and deletes the job's source inputs and generated Comfy output after it has copied the final MP4 to private storage.
- The worker polls ComfyUI history, retrieves a real video output, restores the original source audio when present, re-encodes H.264 MP4, runs ffprobe QC and uploads to the private output bucket.
- Worker status includes task/company IDs, artifact hash, size, ffprobe metadata, workflow hash and Comfy prompt ID. A queued job is never a completed render.
- The default quality gate requires a 1080px short edge, at least 1440px long edge, full-source coverage (90% minimum), original audio when present, and <=50MB output. Coverage bypass is allowed only when the request begins with the explicit `[PREVIEW-ONLY]` marker; such a render is marked `preview_only` and `production_ready=false`.
- No paid provider keys are used by this bridge. Open-weight models still require substantial GPU VRAM, storage, power and model/license review. This code does not provision GPU hardware or download model weights.

## Environment

Copy `genjutsu-worker.env.example` and replace the placeholders. The ComfyUI workflow example is not a ready-made generation graph; the node bindings must match the actual installed workflow. A capability check fails closed when configuration or ComfyUI is unavailable.
