# 10 — VFX trick / AR illusion

**Tier:** Tier 1/2 compositing for simple portal/projection; Tier 3 for photoreal interactions.
**Format:** 9:16, 8–20 s.

## Visual grammar
One clear practical illusion: portal hand, projection on object, portal transition, trampoline portal, or night AR creature overlay. Use original footage/character or generated non-identifiable subject. Track the effect to hand/object perspective.

**Beats / shots:** 0–2 s show impossible effect immediately; 2–5 s reveal hand/object; 5–10 s interaction; 10–15 s camera move through/around effect; 15–20 s payoff and loop.
**Camera:** locked plate or controlled handheld; trackable movement.
**Transitions:** portal wipe, match move, occlusion cut.
**Captions:** one short hook or instruction, large high contrast.
**Palette:** scene natural colors + effect accent.
**Audio:** original impact/warp SFX, ambience, licensed/original music.
**Tools:** FFmpeg + Blender compositor/Godot/2D masks for verified Tier 1/2; Tier 3 for complex realism.
**Do not:** call a static overlay full CGI, use untracked floating effect, imply real dangerous stunt, use real person likeness without consent.

## Recipe card
```json
{"profile":"vfx-trick","agent_id":"assigned-at-runtime","model_route":"profile-specific-route-configured-at-runtime","hook":"A portal opens in the palm or on an ordinary object","beats":[{"time":"0-2","event":"effect appears immediately"},{"time":"2-5","event":"camera reveals hand/object anchor"},{"time":"5-10","event":"subject interacts with effect"},{"time":"10-15","event":"tracked camera passes/turns through portal"},{"time":"15-20","event":"payoff and loop"}],"shots":["effect close-up","medium reveal","interaction insert","tracked wide","loop frame"],"camera":"locked plate or trackable handheld, perspective matched","transitions":["portal wipe","match move","occlusion cut"],"caption_style":"one large hook/instruction, safe-area","palette":["natural scene","single VFX accent"],"audio":"original warp/impact SFX, licensed/original music","pacing":"one illusion, 8-20s","tools":{"finished":"Tier 1/2 Blender compositor/Godot/FFmpeg masks for verified simple VFX","advanced":"Tier 3 video generation/compositing"},"do_not_copy":["untracked floating effect","fake practical safety claim","real-person likeness without consent","static overlay labeled full CGI"]}
```
