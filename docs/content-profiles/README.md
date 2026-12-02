# Autopolis Content Profiles (freeze baseline)

These profiles define **reference techniques**, not content to copy. Every draft must use an original story, characters, composition, script, palette seed and metadata. Tier labels are honest: Tier 1/2 can produce typography, code-animated 2D, Godot scenes and animatics; finished anime/live-action realism requires Tier 3 video-generation access.

## Profile index
1. Anime-cinematic scenic — [01](01-anime-cinematic-scenic.md)
2. Epic creature scale — [02](02-epic-creature-scale.md)
3. Cute anime/cartoon comedy — [03](03-cute-anime-cartoon-comedy.md)
4. Cartoon music/education — [04](04-cartoon-music-education.md)
5. Anime school/slice-of-life — [05](05-anime-school-slice-of-life.md)
6. Live-action cinematic — [06](06-live-action-cinematic.md)
7. Casual AI/home-video realism — [07](07-casual-ai-home-video.md)
8. Desi remix comedy — [08](08-desi-remix-comedy.md)
9. Game-feel/car/speed edit — [09](09-game-car-speed-edit.md)
10. VFX trick — [10](10-vfx-trick.md)
11. Typographic explainer — [11](11-typographic-explainer.md)
12. Talking-head + inserts — [12](12-talking-head-inserts.md)

## Freeze policy
- `PUBLISH_MODE=draft`; `AUTO_PUBLISH=false`.
- Render callback is draft-only even if environment flags are accidentally changed. Direct YouTube owner upload also blocks `PUBLISH_MODE=draft`, `AUTO_PUBLISH=true`, public privacy, missing `owner_approved=true`, or missing passing Content/Diversity Gate evidence. Public release must use a separate owner-controlled flow.
- No social upload before Content Gate and Diversity Gate pass, owner approval, private/unlisted upload, and later explicit public release.
- No merge/deploy without owner approval.
- Every reel recipe is JSON and includes hook, beats, shots, camera, transitions, caption style, palette, audio, pacing, tools, and `do_not_copy`. Template cards use `agent_id`/`model_route` placeholders; runtime must replace them with the actual assigned agent and explicit profile route.
- Same profile + same template cannot recur within 7 days.
- Keep 20 recent video fingerprints for similarity checks.
- Academy is a roster, not active capacity. Graduate agents profile-by-profile only after 10 distinct approved drafts, with 5–10 agents in the initial profile cohort.
- A Tier 1/2 storyboard is labeled **ANIMATIC**, never “movie”, “anime footage”, or “live-action”.

## Render routing
See [renderer routing contract](renderer-routing.md) for the per-profile provider map and required recipe/compliance/visual-review marker blocks. Missing markers fail closed.

## Profile-specific QC
See [profile-specific visual QC](profile-qc.md). Every profile requires actual reviewer identity/timestamp and its own checklist; no self-certification.

## Historical diversity backfill
See [history backfill requirements](history-backfill.md). Legacy published videos without measured fingerprints are a hard reject; do not invent hashes.

## Required evidence per draft
A draft package includes recipe JSON, tier/tool disclosure, MP4 or explicit animatic artifact, 8-frame contact sheet, technical QC, content QC, diversity comparisons against up to 20 recent videos, negative-test log, and a draft-only preview link. Missing evidence is a rejection, not a warning.
