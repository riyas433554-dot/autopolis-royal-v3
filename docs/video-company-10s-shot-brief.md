# Video Company — production task VC-10S-1080P-001

## Deliverable
Produce one finished 10.00-second, 1920×1080, 24 fps H.264 MP4 shot with an audible narration track.

## Creative brief
A cinematic establishing shot of a futuristic city at sunrise. Reflective plaza in foreground; layered glass-and-steel skyline; warm sun emerging behind the towers; restrained cyan architectural lights. Camera makes a slow lateral dolly. Mood: hopeful, premium, atmospheric. Use original procedural geometry/materials; no unlicensed characters, logos, music or stock assets.

## Required pipeline
1. Blender: build and render a real animated 3D scene (240 frames at 24 fps, 1920×1080).
2. Piper TTS: generate a narration WAV from the supplied line: “At the edge of a quiet future city, the first light touches the skyline. A new world of ideas is beginning.”
3. FFmpeg: assemble the rendered frames and narration into exactly 10 seconds, 1920×1080, H.264 video + AAC audio.
4. Validate with ffprobe; save a JSON receipt.

## Acceptance gates
- MP4 exists and is non-empty; WAV exists and is non-empty.
- Video stream is 1920×1080, 24 fps, duration 9.95–10.05 seconds.
- Audio stream exists and narration is audible.
- Include source scene/script, render logs, ffprobe metadata and file byte sizes.
- No static title-card substitute; no claim of anime/photoreal quality.
- Mark complete only after real output and all gates pass.

## Execution
Run on GitHub Actions CPU executor. Keep all work on the task branch; do not write to main. This brief is the assigned production specification, not proof that a separate autonomous Video Company worker has executed it.
