# Free GPU feasibility — anime / photoreal video (2026-12-05)

## Decision
**Feasible for experiments and short shots; not a dependable always-on production backend.** Keep GitHub Actions CPU for reproducible Blender/Piper/FFmpeg jobs. Use Kaggle first for occasional open-model GPU experiments; Colab is a fallback for interactive tests.

## Kaggle Notebooks
- Official docs describe free GPU access, with availability queues during busy periods. Published notebook specs include up to 12 hours per GPU session and 20 GB autosaved working storage; the currently listed GPU types/specifications can change. <https://www.kaggle.com/docs/notebooks>
- Practical use: prototype ComfyUI workflows and test compact Wan variants, quantization/offload and short clips. Download checkpoints once, cache only what fits, save outputs/checkpoints to persistent Kaggle datasets or external user storage.
- Limits: GPU allocation is not guaranteed; queue and account eligibility apply. Notebook sessions are ephemeral; outputs outside persistent storage disappear. Large video diffusion models can exceed VRAM/storage/time available on a free session. Do not assume every Wan checkpoint or ComfyUI custom node will fit or install cleanly.

## Google Colab Free
- Official FAQ says GPU/TPU access is heavily restricted, resource limits and GPU types vary, and are not guaranteed. Free notebooks can run at most 12 hours depending on availability and usage; idle runtimes time out. Google does not publish a fixed free GPU-hours quota. <https://research.google.com/colaboratory/faq.html>
- Practical use: one-off notebook experiments and small proof-of-concepts. It is not a reliable unattended ComfyUI server or production queue; free managed runtimes prohibit remote-control / web-service patterns and may terminate intensive non-interactive generation workloads. <https://research.google.com/colaboratory/faq.html?from=20423&from_column=20423>

## Model / quality reality
- Wan + ComfyUI can produce anime-like or photoreal clips, but results depend on the exact model variant, VRAM, resolution, frame count, precision, offload and workflow. Full-size video diffusion at 1080p is not a realistic assumption for a free notebook GPU. Generate at a smaller resolution/short duration, then upscale/interpolate and finish with FFmpeg; this adds time and may soften detail.
- Do not promise cinematic consistency, reliable character identity, or unlimited renders from free GPU tiers. Keep the current CPU Blender pipeline for deterministic 1080p motion graphics and use GPU notebooks only as a best-effort generative enhancement lane.

## Recommended execution pattern
1. Test GPU availability and VRAM at notebook start; fail fast if unavailable/insufficient.
2. Pin model + ComfyUI versions and node dependencies; avoid downloading arbitrary custom nodes at runtime.
3. Render short low-resolution clips first; checkpoint every stage to persistent storage.
4. Export frames/video and metadata; terminate the notebook. Never make the notebook a persistent web server.
5. Treat quota exhaustion, queue delay, session interruption and model download size as normal retryable blockers.

**Bottom line:** Free GPU can support occasional short anime/photoreal experiments, not guaranteed daily production. The current 10-second Blender CPU shot is a real deterministic baseline, not a substitute for generative anime/photoreal quality.
