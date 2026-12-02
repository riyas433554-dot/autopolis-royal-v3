# 06 — Live-action cinematic / AI film

**Tier:** Tier 3 only for finished realistic moving footage. Tier 1/2 storyboard/animatic.
**Format:** 9:16, 20–45 s.

## Visual grammar
Before shots: create a Character Bible (face shape, hair, clothing, age range, props, fixed details) and Location Bible (top-down simple map, entrances, window/light direction, prop placement). Generate shot-specific camera direction separately; reuse bible IDs, not long repeated location prose.

**Beats / shots:** 0–2 s visual question; 2–8 s wide master; 8–15 s over-shoulder; 15–22 s insert; 22–32 s reverse angle; 32–45 s reveal/resolve.
**Camera:** one clear instruction per shot (lens, height, movement, subject); continuity of screen direction and light.
**Transitions:** match cut, motivated cut, brief dissolve only for time passage.
**Captions:** dialogue subtitles only, neutral legible type.
**Palette:** location-specific, locked in bible.
**Audio:** location ambience, dialogue, licensed/original score; realistic AI disclosure.
**Tools:** Tier 3 Wan via ComfyUI / paid video generation; storyboard frames + animatic in Tier 1/2.
**Do not:** claim continuity without bible, describe whole location redundantly in every shot, use real-person likeness without consent, call storyboard a film.

## Recipe card
```json
{"profile":"live-action-cinematic","agent_id":"assigned-at-runtime","model_route":"profile-specific-route-configured-at-runtime","hook":"A character notices an impossible detail in an ordinary room","beats":[{"time":"0-2","event":"visual anomaly hook"},{"time":"2-8","event":"wide master establishes character and location"},{"time":"8-15","event":"over-shoulder investigation"},{"time":"15-22","event":"insert reveals clue"},{"time":"22-32","event":"reverse angle changes meaning"},{"time":"32-45","event":"reveal and emotional resolve"}],"shots":["master wide","over-shoulder","insert","reverse","close-up","final wide"],"camera":"per-shot lens/height/movement; maintain screen direction","transitions":["motivated cut","match cut","short time dissolve"],"caption_style":"dialogue subtitles only, readable contrast and safe area","palette":["locked location palette from bible"],"audio":"location ambience, original dialogue, licensed/original score; AI disclosure","pacing":"6-shot cinematic progression, 20-45s","tools":{"finished":"Tier 3 video generation (Wan/ComfyUI or paid)","fallback":"Tier 1/2 storyboard/animatic"},"do_not_copy":["real actor likeness","existing film shot-for-shot","location inconsistency","long repeated location prompts"]}
```
