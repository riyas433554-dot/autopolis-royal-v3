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

## Current status / limits

This PR adds the Autopolis action allowlist, company-agent tool schema, request validation, dispatch and tests. It does **not** deploy a Genjutsu worker, download model weights, configure paid API keys, stage binary media, or prove a real GPU render. The feature remains unavailable until a worker advertises `genjutsu` and returns verified artifacts.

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

The PR has Autopolis-side validation, capability-gated dispatch, tests, and the worker contract. The existing `render-worker/main.py` is a separate video-render API and does not yet implement the `MEDIA_TOOL_WORKER_URL` capability/job contract. Do not point `MEDIA_TOOL_WORKER_URL` at the render worker until that adapter exists. The Genjutsu action will fail closed when the capability is absent.
