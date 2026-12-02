# 11 — Typographic explainer

**Tier:** Tier 1/2; typography is the intentional visual lead.
**Format:** 9:16, 15–30 s.

## Visual grammar
Bold kinetic typography with color blocking (e.g. red/cream), large hierarchy, kinetic shapes and a clear 0–2 s hook. Use citations for factual/legal claims. It may use text but must not become static small-text cards.

**Beats / shots:** 0–2 s strong hook; 2–7 s one claim; 7–13 s visual metaphor/data; 13–20 s consequence/example; 20–27 s takeaway; 27–30 s CTA.
**Camera:** animated type scale/position, shape wipes, kinetic composition.
**Transitions:** word morph, directional wipe, beat-synced cuts.
**Captions:** primary text is large; body max 6–10 words per frame; readable safe-area and contrast.
**Palette:** red/cream + black/one accent, per profile seed.
**Audio:** narration + original/licensed bed; measured loudness.
**Tools:** Pillow/Manim + FFmpeg; Piper/Kokoro; source citations retained.
**Do not:** small gray text, more than 30% text-only frames across whole video unless profile explicitly passes text-led motion criteria; static slides; unsupported claims.

## Recipe card
```json
{"profile":"typographic-explainer","agent_id":"assigned-at-runtime","model_route":"profile-specific-route-configured-at-runtime","agent_id":"assigned-at-runtime","model_route":"profile-specific-route-configured-at-runtime","hook":"A bold 2-second question or surprising fact in huge type","beats":[{"time":"0-2","event":"high-impact hook"},{"time":"2-7","event":"one sourced claim"},{"time":"7-13","event":"animated visual metaphor/data"},{"time":"13-20","event":"consequence or example"},{"time":"20-27","event":"clear takeaway"},{"time":"27-30","event":"CTA and end card"}],"shots":["kinetic type composition","shape/data animation","metaphor scene","large takeaway","CTA"],"camera":"animated type scale, position and shape; avoid static slide","transitions":["word morph","directional wipe","beat-synced cut"],"caption_style":"bold large type, max 6-10 words/frame, high contrast and safe-area","palette":["red","cream","black","one seeded accent"],"audio":"narration, original/licensed music, loudness measured","pacing":"hook in 2s, 15-30s","tools":{"finished":"Tier 1/2 Pillow or Manim + FFmpeg; Piper/Kokoro voice"},"do_not_copy":["tiny gray text cards","unsupported facts","static slideshow","repeated title and CTA template"]}
```
