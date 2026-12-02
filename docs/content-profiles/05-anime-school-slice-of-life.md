# 05 — Anime school / slice-of-life story

**Tier:** Tier 3 for finished anime footage; Tier 1/2 storyboard/animatic only.
**Format:** 9:16, 20–35 s, 4–6 shots.

## Visual grammar
Original desi school setting: bus stop, classroom, monsoon corridor, tiffin, local uniform that is not a real school's identifiable uniform. Small emotional action, one twist.

**Beats / shots:** 0–2 s emotional hook (empty seat/message); 2–8 s establish two original students; 8–15 s small gesture; 15–24 s emotional misunderstanding; 24–32 s twist/reveal; optional 2 s loop.
**Camera:** establishing wide, over-shoulder, insert, close-up, reaction.
**Transitions:** match on gesture, J-cut/L-cut, motivated cut.
**Captions:** brief dialogue subtitles, high contrast and safe-area; avoid text-card narration.
**Palette:** monsoon teal, warm classroom amber, muted red accent.
**Audio:** restrained ambience, original/licensed score; dialogue only if needed.
**Tools:** Tier 3 video generation for finished anime; Tier 1/2 storyboard panels + Ken Burns animatic.
**Do not:** claim animatic is anime footage, use real student likeness, over-describe location in every prompt.

## Recipe card
```json
{"profile":"anime-school-slice-of-life","agent_id":"assigned-at-runtime","model_route":"profile-specific-route-configured-at-runtime","hook":"A student finds a note in the desk of someone who stopped coming","beats":[{"time":"0-2","event":"note/empty-seat emotional hook"},{"time":"2-8","event":"two original students in a desi school"},{"time":"8-15","event":"small caring gesture"},{"time":"15-24","event":"misunderstanding creates emotional tension"},{"time":"24-32","event":"unexpected kind twist"},{"time":"32-35","event":"quiet reaction / loop"}],"shots":["school establishing wide","over-shoulder","prop insert","close-up","reaction","wide resolve"],"camera":"restrained handheld/push-in, natural eyelines","transitions":["gesture match","J-cut","motivated cut"],"caption_style":"short dialogue subtitles, high contrast, safe margins","palette":["monsoon teal","warm amber","muted red"],"audio":"school ambience, original/licensed emotional score","pacing":"4-6 shots, 20-35s","tools":{"finished":"Tier 3 video generation","fallback":"Tier 1/2 storyboard and Ken Burns animatic"},"do_not_copy":["existing anime plot","real school insignia","real student likeness","long exposition"]}
```
