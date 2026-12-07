# Video Company — Production Recipes

**Purpose:** One standard tool lane per deliverable. Every job saves source assets, final MP4, ffprobe JSON receipt and byte sizes.


## Runtime routing and provider policy

The API router resolves each video task to one specialist lane:
- `anime` → **manual GPU lane:** the previously verified Colab Wan 2.1 notebook at `notebooks/Autopolis_Wan21_Anime_Colab.ipynb`. The API returns `awaiting_manual_gpu` and the notebook path; it does not silently submit to ZeroGPU. Optional ZeroGPU fallback requires the explicit `WAN_ZEROGPU_FALLBACK_ENABLED=true` setting.
- `3d` → **Blender adapter:** reuses the existing `scripts/piper_video_task.py` for Blender + Piper + FFmpeg.
- `editing` → **FFmpeg editor adapter:** trims source clips, normalizes/concatenates them, burns supplied subtitles, and optionally mixes supplied audio.
- `explainer` / `motion-graphics` → existing local FFmpeg motion-graphics renderer.
- `cinematic` → configured free provider.
- `talking-head` → intentionally not integrated in this scope.

The Blender adapter requires Blender, Piper CLI and a mounted voice model at `PIPER_MODEL_PATH`. The FFmpeg editor accepts only source files under `VIDEO_SOURCE_DIR` (default `/data/source-media`); task-supplied paths outside that directory are rejected.

Keep the task deliverable type as `video`, `reel`, `anime`, or `movie` so the existing render dispatch lifecycle is used. Set `video_pipeline` explicitly on the task to one of: `anime`, `cinematic`, `3d`, `explainer`, `talking-head`, `motion-graphics`, or `editing`. Explicit selection takes precedence over keyword detection.

**Provider policy is fail-closed:** every render payload sets `provider_policy=free_self_hosted_only` and `allow_paid_providers=false`. The render service must return `provider_mode=free` or `provider_mode=self-hosted`; missing/unknown mode or a `paid_provider_used=true` flag rejects the job. Paid API providers are not eligible by default.

Configured is not the same as verified. Each lane remains **Configured, not verified** until a real task dispatched through the router produces an MP4 whose path, byte size, resolution and duration are checked from ffprobe/receipt. The previous Colab Wan P3 receipt and MP4 were verified separately; the runtime manual handoff is being registered here.

## Anime — ComfyUI + Wan2.1 Fun Control 1.3B
**Lane:** Keyframe image → Wan2.1 Fun Control I2V/control → 3 clips → FFmpeg concat → Real-ESRGAN → Piper + original music → FFmpeg mux.

1. Create/upload one approved anime keyframe; lock character, costume, palette and camera direction.
2. Create a gentle control-video guide from that keyframe; feed both start image and control video to the native Wan2.1 Fun Control workflow.
3. Generate three sequential clips. Clip 1's last frame becomes clip 2's start image; clip 2's last frame becomes clip 3's start image. Keep prompts/seeds documented.
4. Normalize frame rate, dimensions and pixel format; concatenate and trim/pad to exactly 10 seconds.
5. Extract frames; run Real-ESRGAN x4; resize enhanced frames to delivery dimensions with FFmpeg.
6. Generate narration with Piper. Add original or properly licensed music, ducking it under speech; apply fades.
7. Mux H.264/AAC MP4. Verify duration, resolution, stream codecs, audio presence and file size with ffprobe.

**Model warning:** Wan2.1 T2V 1.3B is not the standard Wan2.1 I2V checkpoint. This lane uses the documented Wan2.1 Fun Control 1.3B model with a reference image and control video. Free GPU availability and VRAM are variable.

## Cinematic — Blender + FFmpeg + Piper (planned Blender adapter; runtime uses configured free video provider)
**Lane:** Blender animated scene/camera → Piper narration → FFmpeg grade, mix and encode.

1. Turn the brief into a shot list, camera moves, lighting, palette and timing.
2. Build original geometry/materials in Blender; animate camera, lights and scene; render numbered frames.
3. Generate narration with Piper; add original/licensed ambience and music.
4. Assemble, grade, mix and encode with FFmpeg.
5. Check timing, resolution, FPS, H.264/AAC streams and loudness; archive .blend, script and receipt.

## 3D — Blender (adapter not integrated yet)
**Lane:** Blender assets → rig/animation → lighting/render → FFmpeg.

1. Define scale, topology/detail target, materials and animation beats.
2. Build or import rights-cleared assets; rig only where needed.
3. Animate objects and camera; render a low-resolution preview.
4. Render final frames and assemble with FFmpeg; add approved audio.
5. Check continuity, textures, clipping, render completeness and ffprobe metadata.

## Explainer — Manim + SVG/diagrams + Piper + FFmpeg (planned; runtime currently uses FFmpeg motion graphics)
**Lane:** Manim Community motion graphics + SVG/diagram assets → Piper voice → FFmpeg.

1. Convert the script into a timed storyboard with one visual claim per beat.
2. Build diagrams, labels and transitions in Manim; keep typography large and contrast accessible.
3. Generate Piper narration and align scene durations to speech.
4. Add original/licensed music quietly; render and assemble.
5. Verify labels, chart values, subtitles and narration against the approved script.

## Talking-head — LivePortrait + authorized voice + FFmpeg (adapter not integrated yet)
**Lane:** LivePortrait portrait animation → Piper or supplied/consented voice → FFmpeg.

1. Obtain explicit permission for the portrait and voice; do not impersonate a real person without authorization.
2. Prepare a clear front-facing source portrait and a supplied/consented driving performance supported by the selected LivePortrait workflow.
3. Generate a preview; check identity drift, eye/mouth motion and artifacts.
4. Generate narration with Piper or use an authorized recording; mix original/licensed music.
5. Assemble with FFmpeg; verify lip-sync, audio clarity, consent record, codecs and duration.

## Universal acceptance gates
- Final MP4 is non-empty; expected WAV/source assets exist.
- ffprobe receipt includes format data and every stream (codec type/name, dimensions, FPS, sample rate/channels where present).
- Duration/dimensions match the brief; audio is present and intelligible.
- No static-card substitute for requested animation.
- Record tool/model versions, seeds, prompts, licenses/consents, source files and errors.
- Mark complete only after artifact and receipt are inspected.
