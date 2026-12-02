# 02 — Epic creature scale

**Tier:** Tier 3 for convincing creature motion; Tier 1/2 low-poly/blocking animatic only.
**Format:** 9:16, 15–30 s, no dialogue required.

## Visual grammar
A colossal original sky-whale or cloud creature glides above a simple pastoral landscape. Sell scale through tiny foreground trees, grazing animals, low-angle wide lens, atmospheric haze and sun flare. Creature anatomy and silhouette must be newly designed.

**Beats / shots:** 0–2 s scale reveal; 2–7 s ground-level wide with tiny people; 7–14 s creature shadow sweeps the field; 14–22 s low-angle underside and cloud wake; 22–30 s distant silhouette disappearing behind mountains.
**Camera:** low-angle, 18–24 mm equivalent, slow tilt/pan; avoid impossible rapid camera moves.
**Transitions:** shadow wipe, motivated pan, hard cut on creature movement.
**Captions:** none or one short scale cue; not explanatory cards.
**Palette:** warm grass, pale sky, creature-specific accent.
**Audio:** wind, low creature ambience, original cinematic score.
**Tools:** Tier 3 Wan/ComfyUI or paid video generation; Tier 1/2 Godot low-poly animatic.
**Do not:** make creature small, use static slide sequence, reuse same creature silhouette every draft, claim photoreal Tier 1/2 output.

## Recipe card
```json
{"profile":"epic-creature-scale","agent_id":"assigned-at-runtime","model_route":"profile-specific-route-configured-at-runtime","hook":"A creature's shadow covers an entire quiet village","beats":[{"time":"0-2","event":"shadow reveals scale"},{"time":"2-7","event":"pastoral wide with tiny foreground figures"},{"time":"7-14","event":"giant original sky-whale crosses sun"},{"time":"14-22","event":"low-angle underside and cloud wake"},{"time":"22-30","event":"creature recedes behind mountain ridge"}],"shots":["ground-level wide","extreme wide","low-angle wide","shadow insert","telephoto silhouette"],"camera":"low-angle 18-24mm equivalent, slow tilt, atmospheric depth","transitions":["shadow wipe","motivated pan","movement match cut"],"caption_style":"none or one brief scale cue","palette":["warm grass","pale sky","one creature accent"],"audio":"wind, creature ambience, original score","pacing":"slow awe then reveal, 15-30s","tools":{"finished":"Tier 3 video generation","fallback":"Tier 1/2 Godot low-poly animatic"},"do_not_copy":["existing creature IP","reference creature design","same scale shot sequence"]}
```
