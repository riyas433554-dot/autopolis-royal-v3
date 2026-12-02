# 03 — Cute anime/cartoon comedy

**Tier:** Tier 1/2 code-animated 2D cartoon; Tier 3 for richer anime motion.
**Format:** 9:16, 12–20 s, 3–5 beats.

## Visual grammar
Original chibi hero versus an oversized, comically intimidating original villain. Joke depends on visual contrast, readable poses and timing—not dense narration.

**Beats / shots:** 0–2 s villain fills frame; 2–5 s tiny hero confidently poses; 5–9 s villain winds up; 9–13 s absurd harmless twist (e.g. villain asks for snack); 13–18 s reaction and loop.
**Camera:** close-up, two-shot, punch-in reaction, silhouette wide.
**Transitions:** whip-pan, impact freeze under 250 ms, snap zoom.
**Captions:** large high-contrast 2-line maximum; punchline emphasis; safe-area.
**Palette:** 3–5 bright colors, separate hero/villain color identities.
**Audio:** original SFX, expressive Piper/Kokoro voice if needed; verify phoneme timing.
**Tools:** Pillow/Manim or custom SVG/canvas + FFmpeg; Rhubarb lip-sync only if actual mouth shapes supported.
**Do not:** use copyrighted character likeness/costume, use tiny gray cards, explain the joke after punchline, repeat same beat template 7 days.

## Recipe card
```json
{"profile":"cute-anime-cartoon-comedy","agent_id":"assigned-at-runtime","model_route":"profile-specific-route-configured-at-runtime","hook":"An enormous villain challenges a hero smaller than his boot","beats":[{"time":"0-2","event":"villain scale reveal"},{"time":"2-5","event":"tiny hero confident pose"},{"time":"5-9","event":"villain dramatic wind-up"},{"time":"9-13","event":"unexpected harmless punchline"},{"time":"13-18","event":"reaction face and loop"}],"shots":["villain close-up","hero low-angle medium","two-shot","punch-in","reaction close-up"],"camera":"snappy punch-ins, clear eyelines, silhouette readability","transitions":["whip-pan","brief impact freeze","snap zoom"],"caption_style":"large bold high-contrast punchline captions, 2 lines max","palette":["hero color","villain color","warm neutral","comic accent"],"audio":"original SFX; optional short voice; lip-sync checked","pacing":"3-5 comic beats, 12-20s","tools":{"finished":"Tier 1/2 vector or code-animated 2D + FFmpeg","enhanced":"Tier 3 video generation"},"do_not_copy":["copyrighted characters","recognizable franchise costumes","same joke/punchline"]}
```
