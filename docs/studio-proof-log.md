# Studio Blueprint and Tool Proof Log

Evidence is never inferred from a planned command. Empty references, unavailable tools or unexecuted checks remain **NOT RUN** or **BLOCKED**.

## Tier 1 — gdtoolkit fixture

- Fixture: `fixtures/gdtoolkit/recipe_probe.gd`
- Command: `gdlint fixtures/gdtoolkit/recipe_probe.gd`
- Expected: exit 0; no lint findings.
- Status: **NOT RUN** — gdtoolkit was not installed/executed in this pass; tool pin and owner-approved run are still required.
- Output log: none (no fabricated log).

## Tier 2 — Recipe Extractor

- Pipeline: ffprobe metadata → ffmpeg contact sheet → ffmpeg scene-cut timestamps → Recipe Card JSON + command ledger.
- Safety contract: allowlisted `ffprobe`/`ffmpeg`, argument arrays only, `shell:false`, bounded timeout, local input only, no URL fetch, append-only JSONL ledger.
- Reference set: 13 reference videos requested.
- Status: **BLOCKED** — the requested 13-reference set is not identified. Library inventory found four video files, but none is verified as that complete rights-cleared set. No file was selected as a substitute; no actual media-analysis output is claimed.
- Output log: none until all 13 references are supplied/available and a human confirms rights.

## Deterministic Academy checks

- Blueprint JSON shape and role/building mapping: CI validation.
- Registry candidate defaults: CI validation requires `owner_verified=false`, `pinned_ref='TBD'`, `license_checked_at IS NULL`, `enabled=false`.
- Recipe Card schema structure and compliance controls: CI validation.
- Media-based Academy scoring: **BLOCKED** until genuine Recipe Cards and evidence logs exist.

## Locked-order exit evidence (latest branch head)

- Step 1 CI: Autopolis CI run #501 (`46222885583`) — PASS; Build Verify run #352 (`46222885606`) — PASS; changed JS lint and production build passed.
- Step 2 atomic claim race: run #21 (`46222885671`) — PASS; exactly one concurrent claimant wins, one loses, task attempts remains 1.
- Step 3 Provider Router: run #258 (`46221565997`) — 73 passed, 1 warning; shared resolver used by request validation and render dispatch.
- Step 4 private callback E2E: run #501 — PASS with environment stripped (`SUPABASE_*`, `HERMES_*`, `VIDEO_RENDERER_*`, `AUTOPOLIS_*`, `NEXT_PUBLIC_SUPABASE_URL`). Output: `8 tests, 8 pass, 0 fail`. Includes auth-before-DB, task/provider/marker binding, wrong task/provider, missing marker, invalid hash/size, unsafe media host, QC failure, replay/idempotency and no-publish private path.
- Node suite: Build Verify #352 — `59 tests, 59 pass, 0 fail`.
- Render-worker suite: Video render worker tests run #268 (`46222885578`) — PASS; `80 passed, 1 skipped`.
- GitHub worker test workflow now installs ffmpeg explicitly and runs the synthetic MP4 recipe/contact-sheet/ffprobe test plus an actual 1280x720 H.264/AAC artifact through the resolution QC. This is a deterministic media fixture, not a provider-generated customer video.
- A separate sandbox smoke proof used preinstalled `/usr/bin/ffmpeg` + `/usr/bin/ffprobe` on a generated synthetic MP4 (not a user reference): `SYNTHETIC_MP4_FFPROBE_PASS=1`, duration 1.200s, MPEG-4 320x180 @24/1, AAC audio, SHA-256 `c9d040541d08a5be6839bc8ce4f2cc072bd19da72eaf5bedabe8bd275b42200e`, contact sheet 5,621 bytes, scene-cut count 0. Exact commands/output are in the attached proof log `autopolis_step4_mp4_proof.txt`.
- This proves the ffprobe/ffmpeg command path on a synthetic fixture only; it is not a production render or proof for the 13-reference set.
- The requested 13-reference set is not identified. Library inventory found four video files, but none is verified as the complete rights-cleared set; no substitutes were analyzed.
- Tier-1 gdtoolkit fixture remains NOT RUN; no gdtoolkit install or invocation was performed.
- Proposal registry SQL remains under `supabase/proposals/`; it was not applied. No merge, deploy, production DB mutation, or `main` change.

Callback E2E and artifact-hash drift checks are covered by CI. The real 720p provider artifact gate remains open; synthetic MP4 tests verify the QC pipeline only. The user's previously supplied reference videos are available in Library (two 720p vertical social videos plus two lower-resolution clips); they are style references, not media to reuse.


## 2026-11-29 branch verification update

Observed at commit `8cae94747d7acff33f313a479644da9c58c02fef` (feature branch only):

- Atomic Agent Claim Race Proof run [46226656202](https://github.com/riyas433554-dot/autopolis-royal-v3/actions/runs/46226656202) — **PASS**. Job log: `ATOMIC_CLAIM_RACE_PASS winner_count=1 loser_count=1 task_attempts=1`.
- Autopolis Build Verify run [46226656123](https://github.com/riyas433554-dot/autopolis-royal-v3/actions/runs/46226656123) — **PASS**. `npm test`: 65 tests, 65 pass, 0 fail. Studio blueprint shape, Recipe Card contract, inert registry seed and Academy evidence-status tests passed; owner-verification/license/pinning/enabled defaults remain false/TBD/null/false.
- Autopolis CI run [46226656135](https://github.com/riyas433554-dot/autopolis-royal-v3/actions/runs/46226656135) — **PASS**.
- Verify Script run [46226656222](https://github.com/riyas433554-dot/autopolis-royal-v3/actions/runs/46226656222) — **PASS**.
- Video render worker tests run [46226656108](https://github.com/riyas433554-dot/autopolis-royal-v3/actions/runs/46226656108) — **PASS**. Dedicated Node tests: 39 pass, 0 fail; private callback E2E: 10 pass, 0 fail; Python render-worker tests: 85 passed, 1 warning. The Python suite includes the provider-router tests.
- Publish test fixture was corrected to include the required `provider: 'youtube'` field after the prior CI observed two 404 responses. The successful Build Verify run confirms the full Node suite is green after this correction.

No install/run was performed locally. No merge, production deploy, production migration, or public media publish was performed. Real rights-cleared 13-reference media analysis and gdtoolkit runtime proof remain blocked/not run as recorded above.

## 2026-11-29 YouTube metadata extraction regression — verified

- Production task #31's published YouTube metadata was inspected read-only: the title was the instruction text “Purpose: Searchable, accurate title for the public launch video.” rather than the actual title. This confirmed a real output defect.
- Regression test added in commit `0588f5ac709de03f27437867ebba59d7040b6892`; metadata cleanup implementation in `82b9540a1e0f97a72dc11ee08825788948edaf0c`; corrected newline fixture in `1a2cd3312461acd94f3a80b44be23351400b2728`.
- Final verified branch head before this proof-log-only commit: `1a2cd3312461acd94f3a80b44be23351400b2728`.
- Video render worker tests run [46230522268](https://github.com/riyas433554-dot/autopolis-royal-v3/actions/runs/46230522268) — **PASS**: 40 Node tests, 10 private callback E2E tests, 85 Python tests (1 warning); syntax and focused ESLint passed.
- Autopolis Build Verify run [46230522218](https://github.com/riyas433554-dot/autopolis-royal-v3/actions/runs/46230522218) — **PASS**: 66 tests, 66 pass, 0 fail; server syntax and production build passed.
- Autopolis CI run [46230522255](https://github.com/riyas433554-dot/autopolis-royal-v3/actions/runs/46230522255) — **PASS**. Atomic claim proof [46230522237](https://github.com/riyas433554-dot/autopolis-royal-v3/actions/runs/46230522237) — **PASS**. Verify Script [46230522219](https://github.com/riyas433554-dot/autopolis-royal-v3/actions/runs/46230522219) — **PASS**.
- The public task #31 video remains the existing 960x540 upload; it was not replaced or republished. A high-quality Seedance 2.5 replacement could not be generated with the currently connected accounts: Magnific reports Seedance 2.5 requires Premium; Canva video generation is upgrade-gated; Lovable AI generation is disabled. No lower-quality model was silently substituted.
- No merge, deploy, production DB mutation, or change to main.