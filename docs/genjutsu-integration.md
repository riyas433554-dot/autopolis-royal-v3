# Optional Open Genjutsu recast integration

This integration adds a guarded `genjutsu_recast` action to the existing company media-tool dispatch. It does not replace Blender, Godot, VFX/CGI, FFmpeg, or the current video renderer.

## Routing contract

The media worker must advertise the `genjutsu` feature at `GET /v1/capabilities` before Autopolis exposes this action. It must accept `genjutsu_recast` at `POST /v1/jobs`, and return a task/company-scoped job ID. Polling must return the same task/company IDs and a terminal status.

A request requires at least two safe relative `input_paths`:
- driving video (MP4/MOV supported by the installed runtime)
- one character reference image (PNG/JPEG/WebP)

The paths must already be staged in the isolated worker workspace. This PR does not add binary upload or asset-library staging; the existing private task bundle carries text source files only. Do not pretend a path exists unless the worker confirms it.

## Worker implementation requirements

- Install/configure Open Genjutsu or its audited ComfyUI workflow on a separate GPU-capable worker, never on the Autopolis web dyno.
- Keep the local Genjutsu/ComfyUI service bound to loopback/private networking; expose only the authenticated Autopolis worker bridge over HTTPS.
- Use a short preview by default. Require explicit user confirmation before any billable provider generation or HD/upscale stage.
- Keep provider API keys in worker environment/secret storage; never accept keys in task prompts, source bundles, or job payloads.
- Preserve original audio only when the selected workflow actually supports it; otherwise report that audio restoration is not available and let the existing FFmpeg pipeline mux the original track.
- Validate non-empty playable output with ffprobe, verify output hash/size, and return an artifact receipt. Queued/running is not success.
- Enforce per-task/company ownership, idempotency, timeouts, cancellation, and cleanup of temporary media.
- Do not automatically send user footage or likeness references to third-party providers without the user’s explicit consent for that job.

## Private task media staging (new branch-only implementation)

- Storage bucket: `autopolis-company-media`, private, no anon/authenticated bucket policies.
- Owner-authenticated `POST /api/company-media-upload` validates task/company ownership, basename, extension, MIME and declared size before issuing a signed upload URL.
- Per-file limit: 50 MB driving video; 10 MB image. Allowed source formats: MP4/MOV/WebM and PNG/JPEG/WebP.
- Object keys are namespaced as `company/{companyId}/tasks/{taskId}/{uploadUUID}/{filename}`.
- Company agent dispatch verifies each object exists inside the exact task/company prefix and generates 30-minute signed download URLs. The worker receives `media_inputs` with path-to-URL mappings; signed URLs must never be logged or exposed in task output.
- Migration `20261201000100_private_company_media_storage.sql` is branch-only and must not be applied to production without the normal review/deploy step.

Upload flow: owner calls the API with task_id, company_id, filename, content_type and size_bytes; use the returned Supabase signed-upload token with the Supabase client `storage.from(bucket).uploadToSignedUrl(path, token, file)`. Then pass the returned object `path` values as `input_paths` to the Genjutsu action. Do not put raw media bytes or signed URLs into prompts or text artifacts.

## Current status / limits

This PR adds the Autopolis action allowlist, company-agent tool schema, request validation, dispatch, private signed media staging and tests. It does **not** deploy a Genjutsu GPU worker, download model weights, configure paid API keys, or prove a real GPU render. The feature remains unavailable until a worker advertises `genjutsu` and returns verified artifacts.

## Candidate upstreams

- [abdullayevziyodulla/open-genjutsu](https://github.com/abdullayevziyodulla/open-genjutsu): local studio; hosted model providers require the owner's own provider accounts/credits.
- [StoicEnso/open-genjutsu](https://github.com/StoicEnso/open-genjutsu): ComfyUI local-first app; documented preview is small/short and production human recasting/long clips remain unverified.

Keep upstream code and model weights separate; review their licenses and each model's commercial terms before deployment.


## Strict media input contract

The company tool accepts 1 driving clip followed by 1–5 character-reference images:
- Driving clip: MP4, MOV, or WebM
- Reference images: PNG, JPEG, or WebP
- Source clip should be a short preview (the local-first upstream currently processes up to 49 frames / about 2 seconds in its bounded preview path).

The input paths must refer to real files in a task-scoped media workspace. Current company task artifact storage is text-only and the tool does not upload binary media. Therefore, a deployment must add a private media-staging channel and resolve each path under a task/company-owned workspace before it advertises the `genjutsu` feature. Never let the worker read arbitrary host paths.

## Current integration state

The PR has a separate `Dockerfile.genjutsu`/`render-worker/genjutsu_bridge.py` worker implementing the media-tool capability/job contract. It is not the existing `render-worker/main.py` service. Configure `MEDIA_TOOL_WORKER_URL` only to a deployed bridge with private ComfyUI, shared input/output volumes, the exact 14B model/custom nodes, `SUPABASE_URL`, `AUTOPOLIS_PUBLIC_URL` and the shared `MEDIA_TOOL_WORKER_TOKEN`. It fails closed until node/model readiness passes.
