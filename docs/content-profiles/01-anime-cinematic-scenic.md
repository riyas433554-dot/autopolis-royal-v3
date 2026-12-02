# 01 — Anime-cinematic scenic

**Tier:** 3 video generation for finished cinematic motion; Tier 1/2 only storyboard/animatic. Never label an animatic as a finished anime film.
**Format:** 9:16, 20–30 s, music-driven, no dialogue.

## Visual grammar
Painterly sky and clouds, vast negative space, small traveller, one portal/door, water reflection, optional distant sky-ship and restrained lens flare. Establish scale with wide shots; motion comes from cloud drift, water ripples, cloth and camera parallax.

## Beats / shots
1. 0–2 s: striking portal silhouette against huge sky (hook).
2. 2–8 s: wide establishing landscape; traveller enters frame.
3. 8–15 s: medium-wide approach; reflection reveals another sky.
4. 15–23 s: portal opens; sky-ship crosses far background.
5. 23–30 s: emotional reveal, hold on original composition and loop via cloud motion.

**Transitions:** match cut through portal, slow dissolve only between distinct compositions.
**Captions:** none; optional 1–3 word title card only, not narration.
**Palette:** custom pastel cyan / peach / indigo, palette sampled from reference technique, not copied.
**Audio:** original/licensed instrumental, music-synced motion, no dialogue.
**Tool/tier:** Tier 3 Wan via ComfyUI or paid video-gen; Tier 1/2 storyboard + Ken Burns animatic.
**Do not:** use small gray text cards, copy reference composition/frame, fake generated footage with still slides, add dialogue.

## Recipe card
```json
{"profile":"anime-cinematic-scenic","agent_id":"assigned-at-runtime","model_route":"profile-specific-route-configured-at-runtime","hook":"A tiny traveller faces a glowing door beneath an impossibly vast sky","beats":[{"time":"0-2","event":"portal silhouette hook"},{"time":"2-8","event":"wide landscape and traveller"},{"time":"8-15","event":"water reflection reveals alternate sky"},{"time":"15-23","event":"portal opens; distant original sky-ship passes"},{"time":"23-30","event":"quiet reveal and seamless cloud-motion loop"}],"shots":["extreme wide","wide tracking","reflection insert","low-angle portal","wide hold"],"camera":"slow parallax, gentle push-in, horizon stable","transitions":["portal match cut","soft dissolve between distinct scenes"],"caption_style":"none; optional minimal title","palette":["sky cyan","peach","indigo"],"audio":"original/licensed instrumental, no dialogue","pacing":"music-driven, 20-30s","tools":{"finished":"Tier 3 video generation","fallback":"Tier 1/2 storyboard animatic"},"do_not_copy":["reference characters","exact composition","reference frame sequence"]}
```
