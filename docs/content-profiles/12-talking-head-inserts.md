# 12 — Talking head + inserts

**Tier:** Tier 1/2 for animated original avatar/voice; Tier 3 for realistic AI presenter.
**Format:** 9:16, 20–45 s.

## Visual grammar
Original non-real-person avatar or consented presenter; conversational delivery with relevant inserts. Tutorial promise is specific and demonstrated, not just narrated.

**Beats / shots:** 0–2 s problem/hook; 2–8 s talking-head promise; 8–15 s insert/demo; 15–23 s close-up/second insert; 23–35 s result; 35–45 s concise CTA.
**Camera:** medium head-and-shoulders, cutaway detail, screen/object insert; keep avatar identity stable.
**Transitions:** J-cut/L-cut, hard cut to insert, punch-in.
**Captions:** word/phrase timed, large, two lines max; avoid covering face or demo.
**Palette:** neutral background + one brand accent.
**Audio:** clear voice, room tone, low licensed/original bed; no synthetic lip-sync claim unless checked.
**Tools:** Piper/Kokoro voice; Rhubarb lip-sync for supported 2D mouth shapes; Tier 3 for realistic video.
**Do not:** clone a real person without consent, make unverifiable claims, use talking head without visual inserts, mismatch lip sync.

## Recipe card
```json
{"profile":"talking-head-inserts","agent_id":"assigned-at-runtime","model_route":"profile-specific-route-configured-at-runtime","hook":"Presenter states one specific problem viewers can solve","beats":[{"time":"0-2","event":"problem hook"},{"time":"2-8","event":"talking-head promise"},{"time":"8-15","event":"first insert demonstrates step"},{"time":"15-23","event":"second insert or mistake example"},{"time":"23-35","event":"visible result/proof"},{"time":"35-45","event":"short CTA"}],"shots":["medium presenter","object/screen insert","close-up","comparison insert","result shot"],"camera":"stable medium, modest punch-in, inserts match narration","transitions":["J-cut","L-cut","hard insert cut","punch-in"],"caption_style":"phrase-timed captions, large, 2 lines max, face-safe","palette":["neutral background","one accent"],"audio":"clear original voice, room tone, low original/licensed bed","pacing":"demonstration-led, 20-45s","tools":{"finished":"Tier 1/2 original 2D avatar + Piper/Kokoro + Rhubarb if mouth shapes verified","realistic":"Tier 3 video generation with disclosure"},"do_not_copy":["non-consensual real-person likeness","unverified claims","no visual inserts","lip-sync presented as verified without QC"]}
```
