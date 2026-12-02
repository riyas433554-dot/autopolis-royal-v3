# 09 — Game-feel / car / speed edit

**Tier:** Tier 1/2 Godot 4 Movie Maker only after render path verified; otherwise storyboard/animatic.
**Format:** 9:16, 10–20 s.

## Visual grammar
Original vehicle/model and track; sunset palette; speed lines, FOV warp, controlled shake, drift smoke, tire marks. Build an actual 3D scene, not a text-card video.

**Beats / shots:** 0–2 s car silhouette/hook; 2–5 s rolling low shot; 5–10 s corner entry; 10–14 s drift with exterior tracking; 14–20 s exit/reveal.
**Camera:** low chase, wheel close-up, tracking wide, cockpit insert; FOV warp tied to speed.
**Transitions:** whip-pan, speed-ramp, motion match.
**Captions:** none or short bold timing labels.
**Palette:** pink sunset, deep plum shadows, warm highlights.
**Audio:** engine revs, tire squeal, original/licensed beat; verify sync.
**Tools:** Godot 4 Movie Maker/render pipeline; FFmpeg post; Tier 1/2. Confirm actual render output on device/CI before graduation.
**Do not:** use real car brand/trademark unless permitted, claim game engine render if only browser canvas, use uncontrolled shake that hides action.

## Recipe card
```json
{"profile":"game-feel-car-speed-edit","agent_id":"assigned-at-runtime","model_route":"profile-specific-route-configured-at-runtime","hook":"Original car snaps into a pink-sunset drift","beats":[{"time":"0-2","event":"silhouette and tire sound hook"},{"time":"2-5","event":"low rolling tracking shot"},{"time":"5-10","event":"corner entry and FOV build"},{"time":"10-14","event":"drift, speed lines and controlled shake"},{"time":"14-20","event":"clean exit and sunset reveal"}],"shots":["low chase","wheel close-up","corner wide","tracking drift","cockpit insert"],"camera":"Godot 3D camera, speed-linked FOV, controlled shake","transitions":["whip-pan","speed-ramp","motion match"],"caption_style":"none or brief bold timing text","palette":["pink sunset","deep plum","warm highlight"],"audio":"engine, tire squeal, original/licensed beat","pacing":"fast, 10-20s","tools":{"finished":"Tier 1/2 Godot 4 Movie Maker only after actual render verification","post":"FFmpeg"},"do_not_copy":["brand/trademark car identity without rights","browser canvas mislabeled as Godot render","unreadable excessive shake"]}
```
