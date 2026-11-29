# Media toolchain and 37-company readiness audit — 2026-11-29

## Scope and evidence

This is a repository/production-data audit, not a claim that a workstation or render machine was tested. Evidence checked:
- Company agent tool schema in `api/agent-run.js` and `api/agent-tools.js`.
- Existing video dispatch/QC adapter in `api/video-renderer.js`.
- Read-only live Supabase query of companies 1–37 and their tasks/statuses on 2026-11-29.
- Official Godot 4.4 documentation for offline movie recording: https://docs.godotengine.org/en/4.4/tutorials/animation/creating_movies.html
- Official Godot documentation describes FFmpeg as a post-processing/conversion path: https://docs.godotengine.org/en/stable/tutorials/animation/creating_movies.html
- FFmpeg must be present in the actual worker image and stream-probed; a code integration or env URL is not installation evidence.

## Tool capability audit

| Toolchain | Existing evidence | Missing / not verified |
|---|---|---|
| Godot 4 | Agents can author Godot source/project files and instructions. | No verified company-agent headless import/test/export executable path or successful output artifact. |
| Blender | No Blender CLI/MCP execution path in company tool schema. | Worker binary, Python scripting, render/export, artifact return and smoke-test receipt. |
| FFmpeg / ffprobe | Existing external video-renderer dispatch and callback QC exist. | This does not prove FFmpeg is available to company agents. Need worker capability response, version, probe/transcode test, output receipt. |
| VFX / compositing | Video renderer accepts a script for a separate render service. | No verified compositor graph/asset pipeline or reproducible compositing worker. |
| CGI | Concept and shot planning can be written. | No verified Blender/Cycles/Eevee scene render path, camera/light/material pipeline, or artifact receipt. |
| SFX / audio | Agents can write audio briefs/scripts only. | No verified synthesis/DSP tool, audio export, waveform/loudness QC, or playback artifact. |
| Voice / narration | Existing video renderer extracts narration text from deliverables. | No verified TTS engine/provider, voice selection, generated audio artifact, pronunciation/coverage QC. |

This branch adds a guarded company-only media worker adapter, private source bundle transfer, result polling and tool schema. It supports capability discovery and asynchronous job submission only when `MEDIA_TOOL_WORKER_URL` and `MEDIA_TOOL_WORKER_TOKEN` point to a compatible worker. **No worker URL/token was configured or verified in this branch, and no real render/build is claimed.** The worker must advertise each feature before the agent may submit that action.

Required worker contract:
- `GET /v1/capabilities` with bearer auth returns `{ worker, features: string[], versions: object }`.
- `POST /v1/jobs` with bearer auth accepts task/company ID, a fixed action, safe relative project/input paths, and a bounded request; returns `{ job_id, status }`.
- `GET /v1/jobs/{job_id}` with bearer auth returns the original `task_id` and `company_id`, terminal/nonterminal status, result, artifacts, and receipt. The API verifies task/company ownership before returning outputs.
- API reads the task's private source files through the branch-only service-role RPC `read_company_artifact_files_for_media_worker`, sanitizes paths/reserved files, and sends a bounded text bundle (≤100 files, ≤5 MB; each ≤100 KB) with the job. The migration is not applied in production.
- Worker must use fixed executable adapters, not arbitrary shell/command strings; isolate jobs, limit CPU/GPU/time/disk, reject path traversal, and keep company artifacts private.
- A job submission is not completion. Worker must provide status/result polling and an artifact receipt with hashes, tool versions, exit code, logs, and QC. Company agents now have a scoped polling tool, but worker-side result polling is not configured or verified. Until that is implemented and connected, tool status remains not configured/unavailable.

## Company readiness and launch needs

Live database snapshot: canonical companies 1–37; 1–17 have 19 tasks total, 11 done and 8 errors; companies 18–37 have **0 tasks**. “Done” is only task status and may represent written planning, not a built/tested product. Existing task errors include failed final deliverable, worker lease expiry, and timeout.

### Existing companies 1–17

| ID | Company | Live tasks | Needed to become production-ready |
|---:|---|---|---|
| 1 | AppCraft Studio | 1 error | Recover failed app package; add Android/iOS build, emulator/device tests, signing-safe release checklist, source handoff. |
| 2 | WebNest Studio | 1 error | Recover website package; add install/build, responsive browser checks, accessibility/SEO/performance smoke tests and deploy-preview artifact. |
| 3 | Documentary & Archive Studio | 1 done | Verify sources/rights, archive provenance, interview consent workflow, edit timeline, subtitles and final export QC. |
| 4 | Royal Film & Movie Studio | 1 done | Convert pitch into script/shot breakdown, storyboard, production schedule, asset/rights ledger, audio/voice and final render pipeline. |
| 5 | Autopolis Cartoon Studio | 1 error | Inspect saved draft before retry; fix lease/timeout, add animatic/storyboard, character consistency, dialogue/SFX and rendered short QC. |
| 6 | Video & Content Studio 1 | 1 done | Turn launch pack into a real video job: scene assets, narration, SFX/music rights, FFmpeg probe, captions and final video artifact. |
| 7 | VFX & Editing Studio | 1 error | Recover failed portfolio; install/test compositor pipeline, Blender/CGI scene render, alpha/EXR handling, color management, shot-level QC. |
| 8 | Client Solutions Studio | 2 done | Verify CRM schema against an actual sandbox; add import/export, dedupe, consent/opt-out, audit log and human review tests. |
| 9 | Tech Research Company | 1 done | Add reproducible prototype repo, benchmark/test data, source citations and validation results rather than brief-only completion. |
| 10 | Video & Content Studio 2 | 1 error | Inspect draft before retry; fix worker lease; add vertical 9:16 render, captions, hook/retention QC, voice/SFX mix and platform-safe export. |
| 11 | Brand & Portfolio Studio | 1 done | Generate real brand assets/site files; verify responsive rendering, contrast, licensing and export bundle. |
| 12 | Game Studio A | 1 error | Recover timeout; add Godot 4 headless import/test/export, project cache isolation, smoke scene and artifact manifest. |
| 13 | Social & Ads Agency | 1 done | Add platform-format exports, creative asset generation, claims/brand checks, campaign tracking and measured test results. |
| 14 | Autopolis Anime Studio | 1 done | Move IP bible to pilot production: storyboard/animatic, character/scene assets, voice/SFX, compositing, render and QC. |
| 15 | Automation Solutions Co | 1 done | Execute workflow in sandbox with mock credentials; test retries, idempotency, permission scopes, audit and failure recovery. |
| 16 | Vyom Construction | 2 done | Verify estimates against explicit assumptions; add CAD/BIM/3D visualization workflow, quantity-check review, safety/compliance review and no-fabricated-project rule. |
| 17 | Game Studio B | 1 done | Convert starter package into playable Godot project; headless tests, input/controller test, export build and reproducible handoff. |

### Companies 18–37 — no company tasks in live snapshot

| ID | Company | Minimum launch backlog / required tools |
|---:|---|---|
| 18 | Royal Palace HQ | Council/strategy briefs, approval workflow, decision register, protocol calendar, role-based access and immutable approval history. |
| 19 | Robotics Lab | ROS/robotics simulation, embedded build toolchain, hardware-in-loop boundary, sensor/actuator mock tests, firmware signing and safety review. |
| 20 | Grand Library | Catalog schema, metadata ingestion, dedupe, search/index, digital archive storage, provenance/rights, reader request workflow and backup/restore. |
| 21 | Review Company | Review submission pipeline, moderation queue, anti-spam/fraud signals, rating aggregation, appeals, published leaderboard snapshots and audit trail. |
| 22 | Game Center | Game build registry, launch/arcade session service, automated playtest harness, scores/tournament rules, anti-cheat and ratings/review moderation. |
| 23 | Horizon Port | Vessel/cargo manifest schema, simulated port control, berth/route planning, beacon/status events, reconciliation, incident and audit workflows. |
| 24 | Architecture Studio | Blender/CAD/BIM authoring, geometry validation, material/lighting, camera render, export formats, scale/unit checks and client review artifact. |
| 25 | Learning Academy | Curriculum builder, lesson/quiz authoring, progress/evaluation, accessibility, content provenance and learner data privacy. |
| 26 | Award Center | Eligibility/nominations, conflict-of-interest controls, jury review, score aggregation, show rundown, trophy assets and published results audit. |
| 27 | Data Science Lab | Data ingestion/validation, notebook or Python execution sandbox, experiment tracking, model evaluation, reproducibility, data lineage and privacy. |
| 28 | Music Production | DAW/audio pipeline, MIDI/instrument synthesis, SFX generation, mixing/mastering, loudness/peak checks, stem export and licensing ledger. |
| 29 | Security Command | Threat model, access audit, incident workflow, alerting, secrets handling, tabletop exercises and defensive-only tooling; no unapproved surveillance. |
| 30 | Publishing House | Editorial workflow, manuscript versioning, fact/citation checks, copyediting, layout/export, rights/ISBN metadata and proof review. |
| 31 | Information Market | Product/store catalog, inventory, information exchange, token counter, escrow/payment sandbox, dispute workflow, transaction audit and fraud controls. |
| 32 | ECC Team | Candidate intake, structured interviews, skill evidence, role matching, onboarding, task assignment, placement tracking and consent/privacy controls. |
| 33 | Royal Treasury / Token Bank | Ledger with double-entry invariants, budget approvals, reconciliation, lending rules, risk controls, audit/export and sandbox-only financial operations. |
| 34 | AI Research Lab | Model/provider registry, benchmark harness, eval datasets, safety/red-team suite, reproducible experiment reports, cost/latency tracking and gated model deployment. |
| 35 | Localization Studio | Translation memory, terminology glossary, locale QA, string extraction/import, pseudo-localization, RTL/layout tests, subtitle and voice localization. |
| 36 | Cloud Infrastructure | IaC plans, isolated staging, deployment/rollback, monitoring, SLOs, secrets/backup controls, cost alerts and incident runbooks. |
| 37 | Observatory | Verified astronomy/weather data sources, forecast provenance, trend analysis, visualization, alert thresholds, public event calendar and uncertainty labels. |

## Recommended implementation order

1. **Worker foundation first:** separate isolated worker image with Godot 4 headless, Blender background, FFmpeg/ffprobe, audio stack and explicit capability/version report. Do not install these heavyweight tools into the public web/API process.
2. **Smoke-test each executable:** version check, tiny Godot project import/test/export, Blender procedural cube render/export, FFmpeg test pattern + audio probe/transcode, generated SFX WAV and TTS sample; store hashes and logs.
3. **Job/result lifecycle:** queue, leases, bounded concurrency, cancel/retry, artifact storage, status polling, output hashes, QC receipts and private-by-default permissions.
4. **Company-specific pipelines:** 12/17 game studios → 7 VFX/CGI → 6/10 video → 14 anime/4 movie → 28 audio/voice → remaining companies by table.
5. **Readiness evidence:** only mark a company ready after its toolchain is online, task backlog is defined, acceptance tests pass, and deliverables are independently verified.

## Safety and non-actions

- No production DB writes, migration, merge or deploy in this audit.
- No Render environment variables or service configuration changed.
- No company readiness status was changed.
- No claim that Godot/Blender/FFmpeg/audio/voice binaries ran successfully.

## Open-source runtime choices (research)

Use a separate, isolated media worker rather than putting large binaries in the web/API service:

- **Godot 4:** use the editor binary in headless mode for import, test and export. The official command-line guide documents `--headless`, project paths and export presets/templates. Build a tiny fixture project and require its import/test/export receipt before enabling `godot` feature: https://docs.godotengine.org/en/4.4/tutorials/editor/command_line_tutorial.html
- **Blender:** background CLI render is supported without a display server; use fixed argument templates and job-specific workspaces, not model-generated shell commands. Official manual: https://docs.blender.org/manual/en/latest/advanced/command_line/render.html
- **FFmpeg + ffprobe:** keep both in the video worker. Probe inputs first, then transcode/mux with bounded presets; FFmpeg documents separate command-line tools for ffmpeg and ffprobe: https://www.ffmpeg.org/documentation.html
- **SFX:** start with deterministic procedural synthesis (oscillators, noise, envelopes, filters) in Python + NumPy/SciPy/SoundFile. This avoids downloading a large generative audio model and is CPU-friendly; the trade-off is less natural Foley than a high-quality sample/model pipeline. A small deterministic synthesizer can be implemented as original project code; no third-party SFX model was added.
- **Voice:** evaluate Piper as a local TTS engine (`pip install piper-tts`) for CPU-capable narration; Piper's engine is GPL-3.0-or-later, and voice models have separate licenses; check distribution obligations and each model card before commercial use. Engine source: https://github.com/OHF-Voice/piper1-gpl; voice licensing: https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/LICENSING.md
- **CGI/VFX:** Blender for scene/asset creation and render passes, FFmpeg for assembly/audio/mux, with explicit alpha/color-space handling and per-shot QC. Do not claim cinematic quality from a successful CLI render alone; quality needs reference-based review.

These are recommended building blocks, not evidence they are installed or enabled in production. Feature flags must remain absent until each worker smoke test passes.


## Private artifact bundle migration

The branch adds `20261129173000_company_artifact_files_read_for_media_worker.sql`. It exposes a service-role-only reader over `autopolis_private.company_deliverable_files` so the company agent API can send its own task's private source files to the isolated worker. The existing private-file writer enforces a 20-file / 500 KB task limit; the media adapter also rejects reserved secret paths and caps each file at 100 KB. This migration has not been applied to production. It must be reviewed and applied only with explicit production migration approval; without it, media dispatch fails closed rather than running against missing source.
