# 04 — Cartoon music / education

**Tier:** Tier 1/2 original 2D character animation.
**Format:** 9:16, 15–30 s, loopable; e.g. Hindi vocabulary song.

## Visual grammar
Two or three original 2D characters teach one tiny concept through action and a repeatable lyric. Keep each word paired with a clear object/action.

**Beats / shots:** 0–2 s word/object hook; 2–8 s character demonstrates; 8–15 s lyric repetition with gesture; 15–22 s call-and-response; 22–30 s loop back to first pose.
**Camera:** medium two-shot, object close-up, simple side-view.
**Transitions:** gesture match, musical cut, looping pose.
**Captions:** lyrics timed to syllables, large rounded type, one phrase at a time.
**Palette:** friendly 4-color set, strong character contrast.
**Audio:** original melody/lyrics or verified CC0/licensed track; mix voice/music clearly.
**Tools:** SVG/canvas/Pillow/Manim + FFmpeg; Piper/Kokoro voice, Rhubarb only for supported mouth shapes.
**Do not:** use copyrighted melodies/lyrics, crowd screen with definitions, let captions lag the sung words.

## Recipe card
```json
{"profile":"cartoon-music-education","agent_id":"assigned-at-runtime","model_route":"profile-specific-route-configured-at-runtime","hook":"A character discovers one Hindi word through a funny visual action","beats":[{"time":"0-2","event":"word and object appear together"},{"time":"2-8","event":"character demonstrates meaning"},{"time":"8-15","event":"original lyric repeats with gesture"},{"time":"15-22","event":"call-and-response with second character"},{"time":"22-30","event":"pose and melody resolve into loop"}],"shots":["medium two-shot","object close-up","side-view action","reaction","looping wide"],"camera":"simple readable 2D staging","transitions":["gesture match","musical cut","loop match"],"caption_style":"large lyric captions syllable-synced, one phrase at a time","palette":["friendly base","character A accent","character B accent","contrast neutral"],"audio":"original melody and lyrics or verified CC0/licensed music","pacing":"musical repetition, 15-30s loop","tools":{"finished":"Tier 1/2 SVG/canvas/Pillow/Manim + FFmpeg + Piper/Kokoro","lip_sync":"Rhubarb only when mouth shapes are verified"},"do_not_copy":["copyrighted melody","existing lyric","known character design","dense definition cards"]}
```
