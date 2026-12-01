# Free-first video agent workbench

Status: design and task-routing contract only. This does not claim that a media worker is online or that a finished video has been rendered.

## Decision

- Do not add or enable Genjutsu / OpenJutsu / ComfyUI / Wan video generation in the company toolchain.
- Do not require paid GPU rental, paid video APIs, or paid model endpoints.
- Do not mark AI-generated video capability as available just because a workflow or model is documented.
- Use the existing media-tool worker contract only when its capability endpoint confirms a tool is installed and smoke-tested. Otherwise agents produce source assets, project files, scripts, edit decisions, and QC reports—not a false render-complete result.
- Optional free hosted GPU demos may be explored only as best-effort experiments; they are not a production dependency, and no user media should be uploaded without explicit permission and a privacy/retention check.

## Replace one expensive generation task with a production pod

For each video request, split work into parallel, reviewable deliverables:

1. **Director / brief analyst** — extract target platform, aspect ratio, duration, audience, style references, rights/consent, and acceptance criteria; flag missing essentials.
2. **Script + storyboard agent** — write a timed script, shot list, storyboard panels or animatic plan, continuity sheet, and narration/caption text.
3. **3D / CGI artist** — create original Blender scene files, camera/light/material setup, reusable props, and render settings. Use procedural/simple assets where practical; avoid unlicensed reference assets.
4. **Motion / VFX artist** — make title cards, transitions, compositing plans, motion graphics, masks, and per-shot effects using Blender and/or project source.
5. **Editor** — produce a reproducible FFmpeg edit recipe or project timeline: trims, sequencing, crop/scale, titles, captions, transitions, and audio placement.
6. **Sound designer** — create an original sound cue sheet and, when the audio capability is available, procedural SFX/stems; record loudness, peak, duration, and license evidence. Do not claim natural Foley quality from basic synthesis.
7. **Voice / localization agent** — prepare narration, pronunciation notes, subtitle files, and locale variants. Use the already-selected VoiceStudio route only if its endpoint and chosen voice/model are verified and its license permits the use. Otherwise return text/subtitles, not fabricated audio.
8. **Render operator** — run only fixed, capability-advertised Blender/Godot/FFmpeg actions in an isolated workspace. No model-generated arbitrary shell commands.
9. **Independent QC reviewer** — check timing, framing, black/frozen frames, missing media, subtitle sync, audio clipping/loudness, aspect ratio, codec, duration, rights, and reference fidelity; reject and return precise shot-level fixes.

## Default free production route

- **Video editing / assembly:** FFmpeg + ffprobe, with bounded presets and a deterministic edit recipe.
- **3D / CGI / compositing:** Blender background mode; render a low-resolution/low-sample proxy first, then final only after approval of the proxy and resource check.
- **Games / realtime animation:** Godot headless import/test/export or realtime capture only when the corresponding executable and export templates are installed and verified.
- **Audio:** original procedural synthesis and editing where the audio worker advertises the capability; otherwise produce cue sheets, timing, and stems as source deliverables.
- **Voice:** VoiceStudio integration already described by the base toolchain; use only after capability, endpoint, model/voice license, and output receipt checks.
- **No AI video generation dependency:** create shot-by-shot scenes, 2D/3D motion, and edit composites instead of attempting one-shot prompt-to-video.

## Task completion rules

A task is not complete merely because a plan, script, job ID, or queued status exists.

A rendered deliverable must include:
- output artifact path and SHA-256;
- tool versions and exact fixed action used;
- exit status and bounded logs;
- ffprobe metadata (duration, dimensions, frame rate, video/audio streams);
- visual QC and audio QC results;
- rights/source manifest and any required attribution;
- reviewer status: pass / needs-fix, with timecode-based notes.

If a required tool is unavailable, return **blocked_tool_unavailable** plus the missing capability and continue with the next independent source/pre-production task. Never silently substitute a lower-quality model, fake a render, or claim a cinematic/AI-generated result without evidence.

## Capability gates

Before assigning an executable render task, require:
1. authenticated GET /v1/capabilities;
2. exact feature present (for example blender, ffmpeg, vfx, cgi, audio, or voice);
3. a passing tool-specific smoke-test receipt and version;
4. bounded workspace, timeout, concurrency, and artifact storage;
5. job status polling plus verified artifact receipt.

The repository's media action schema alone is not installation evidence. Until a real worker advertises a feature and passes a smoke test, the company agent must remain in planning/source-authoring mode for that feature.

## First backlog for video agents

- Create one 15–30 second original sample brief and storyboard (no copyrighted imitation).
- Build a Blender procedural scene with a camera move, lighting, materials, and three render passes; provide the .blend project and a proxy.
- Produce a 9:16 and 16:9 edit recipe from the same source assets using FFmpeg.
- Create original title/lower-third motion graphics and caption SRT/VTT.
- Prepare a sound cue sheet and test an original procedural SFX WAV only if audio capability is verified.
- Run ffprobe + visual/audio QC on any output; report exact missing tools rather than marking complete.

## Non-actions

No paid service or GPU is required by this workbench. It does not provision a worker, install binaries, set secrets, apply a database migration, deploy, or change live company status. Those remain separate operations and must be verified before being reported as complete.


## Free CPU smoke-test route

The branch now includes `.github/workflows/free-media-smoke.yml` and `scripts/free_media_smoke.py`. On the public repository's standard GitHub-hosted CPU runner, it installs open-source tools and checks:

- Blender procedural CGI frame;
- Godot 4.4.1 headless project import and tiny runtime scene;
- original procedural SFX WAV;
- basic CPU TTS sample via eSpeak NG (only a functional smoke, not premium voice quality);
- FFmpeg title/composite + audio mux and ffprobe stream validation.

It uploads a short-lived evidence artifact (7-day retention). This is a CI smoke test, not an always-on worker, not a company-agent runtime connection, not a full Godot export, and not a cinematic-quality benchmark. Public-runner availability/quota and repository Actions settings still apply; no paid GPU/API is required by this workflow. The actual run result must be checked before saying the smoke passed.
