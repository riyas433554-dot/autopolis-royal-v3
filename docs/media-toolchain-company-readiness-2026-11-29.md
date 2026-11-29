# Media toolchain and 37-company readiness audit — 2026-11-29

## Scope and evidence

This is a repository/production-data audit, not a claim that a workstation or render machine was tested. Evidence checked:
- Company agent tool schema in `api/agent-run.js` and `api/agent-tools.js`.
- Existing video dispatch/QC adapter in `api/video-renderer.js`.
- Read-only live Supabase query of companies 1–37 and their tasks/statuses on 2026-11-29.
- Official Godot 4.4 documentation for offline movie recording: https://docs.godotengine.org/en/4.4/tutorials/animation/creating_movies.html
- Official Godot documentation describes FFmpeg as a post-processing/conversion path: https://docs.godotengine.org/en/stable/tutorials/animation/creating_movies.html
- FFmpeg must be present in the actual worker image and stream-probed; a code integration or env URL is not installation evidence.

## Render deployment audit

Read-only Render inspection of the user's confirmed workspace `Rykon x's workspace` found these existing free services (no service configuration or deployment was changed):

- `autopolis-video-worker` (`srv-dc4n3dbl550s739vr320`): Docker web service, free plan, auto-deploy off, live deployment commit `1a150b6c62aa91cf1fc8f9f9a221af24d95dec8f`. Its configured Dockerfile installs FFmpeg and runs the video-only `render-worker/main.py` bridge. That bridge requires a separate AI Video Studio backend for visual generation and uses the existing narration service; it does **not** expose the new generic `/v1/capabilities` and media-action contract.
- `autopolis-voice-studio` (`srv-dc4sd4u1egvs739ldsc0`): Docker web service, free plan, auto-deploy off, live deployment commit `e582bb10f056ed6cd17329e7f5a087404fe7d743`. Its API implements Piper ONNX CPU speech synthesis and the image downloads `en_US-lessac-medium`. No SFX/music-generation endpoint exists in this service.
- `autopolis-royal-v3` remains on its production `main` service; PR #39 and its generic media adapter are not deployed.

Render service inspection and log retrieval now provide additional live evidence (2026-11-29): Voice Studio's live deployment is commit `e582bb10f056ed6cd17329e7f5a087404fe7d743`; Render logs recorded several `POST /v1/audio/speech` requests with HTTP 200. The same logs recorded `POST /v1/audio/transcriptions` HTTP 404 because this deployed service exposes TTS but no ASR endpoint. Render events recorded two OOM kills at the free service's `512Mi` memory limit (2026-11-27 18:31:32Z and 19:06:24Z), followed by `server_available` events. Thus live TTS has successful request evidence but service memory stability is not established; current health endpoints were not reachable through the web inspection path. The video worker's live deployment is commit `1a150b6c62aa91cf1fc8f9f9a221af24d95dec8f` and remains video-render-only. The deployed worker Dockerfiles contain no Godot or Blender installation. The new branch adapter is not connected to either existing service because their APIs differ.

## Free-hosting fit and safe install decision

- Render Free web services have 512 MB RAM, spin down after 15 idle minutes, and lose local filesystem changes on restart/redeploy/spin-down; free services cannot attach persistent disks. See [Render Free limitations](https://render.com/docs/free) and [compute plans](https://render.com/docs/compute-plans).
- Blender's official Linux minimum is 8 GB RAM, and the current Blender 4.5.17 Linux archive is about 360 MiB compressed. See [Blender requirements](https://www.blender.org/download/requirements/) and [official release archive](https://download.blender.org/release/Blender4.5/).
- Therefore I did **not** install Blender into the existing 512 MB free video worker: that would exceed its documented minimum and risk breaking the live FFmpeg video pipeline. A real Blender/CGI executor needs a suitable runner (e.g. GitHub-hosted standard runner for bounded CPU renders, or a dedicated 8 GB+ worker for larger scenes).
- Godot 4 supports headless CI import/run and command-line export; export requires the editor binary plus matching export templates/presets. See [Godot 4.4 command-line docs](https://docs.godotengine.org/en/4.4/tutorials/editor/command_line_tutorial.html).
- The free Render worker's SQLite job database lives on an ephemeral filesystem; job durability across service spin-down/restart is not guaranteed. Persistent job state and render artifacts must live in Supabase/object storage before claiming production-grade asynchronous media execution.


## Tool capability audit

| Toolchain | Existing evidence | Missing / not verified |
|---|---|---|
| Godot 4 | CI runner Godot 4.4.1 headless project import + script/scene-tree smoke passed. | Godot/export templates not installed in deployed Render worker; company-agent job dispatch and export-template build remain unconnected. |
| Blender | CI runner Blender 4.0.2 Eevee procedural cube scene rendered PNG successfully. | Blender not installed in deployed Render worker; full project/asset pipeline and company-agent job dispatch remain unconnected. |
| FFmpeg / ffprobe | Installed by live video-worker Dockerfile; CI FFmpeg 6.1.1 composite + H.264 640×360 encode and ffprobe QC passed. | Generic company-agent probe/transcode route is not connected to the existing worker; no live agent media-job receipt. |
| VFX / compositing | CI validated a basic FFmpeg drawbox compositing filter over a Blender render. | No full compositor graph, alpha/EXR, color-managed multi-layer shot pipeline or company-agent route. |
| CGI | CI Blender Eevee smoke created camera/light/cube and rendered a PNG. | No deployed Blender scene pipeline for full CGI assets, animation, scene files or production render artifact delivery. |
| SFX / audio | Branch procedural WAV endpoint; 9 unit tests passed and smoke workflow verified preset output. | Endpoint not deployed or exposed to company agents; no music generation, waveform/loudness QC or private artifact delivery. |
| Voice / narration | Existing separate Piper ONNX CPU Voice Studio; CI downloaded `en_US-lessac-medium` and generated/validated a 102,444-byte WAV using Piper 1.8.0. | No direct company-agent voice tool or verified live request to the deployed Render service in this audit. |

This branch adds a guarded company-only media worker adapter and tool schema. It supports capability discovery and asynchronous job submission only when `MEDIA_TOOL_WORKER_URL` and `MEDIA_TOOL_WORKER_TOKEN` point to a compatible generic worker. The existing live video worker is not that worker: its API is video-render-specific and does not implement the `/v1/media/*` contract. **No generic worker URL/capability response or real Godot/Blender/SFX/VFX/CGI run is verified.** The worker must advertise each feature before the agent may submit that action.

Required worker contract:
- `GET /v1/media/capabilities` with bearer auth returns `{ worker, features: string[], versions: object }`.
- `POST /v1/media/jobs` with bearer auth accepts task/company ID, a fixed action, safe relative project/input paths, a bounded request, and `project_files: [{ path, content, mime_type }]`; returns `{ job_id, status }`. API loads the bundle only from the same task's private artifact files, filters by `project_path`/`input_paths`, and caps it at 20 files / 500 KB. Worker must write these files into a fresh isolated job workspace before invoking its fixed adapter.
- `GET /v1/media/jobs/{job_id}` with bearer auth returns the original `task_id` and `company_id`, terminal/nonterminal status, result, artifacts, and receipt. The API verifies task/company ownership before returning outputs.
- Worker must use fixed executable adapters, not arbitrary shell/command strings; isolate jobs, limit CPU/GPU/time/disk, reject path traversal, and keep company artifacts private.

- Current source writer stores text only (max 100 KB/file and 500 KB/task). Binary `.blend` scenes, textures, audio samples, video source assets and other binary inputs are **not transferred** by this bundle. A secure private object-storage upload/download path with per-task ownership and checksums is still required for those assets; do not mark those jobs complete without it.
- A job submission is not completion. Worker must provide status/result polling and an artifact receipt with hashes, tool versions, exit code, logs, and QC. Company agents now have a scoped polling tool, but worker-side result polling is not configured or verified. Until that is implemented and connected, tool status remains not configured/unavailable.

## Verified isolated CI smoke — 2026-11-29

GitHub Actions workflow `.github/workflows/media-toolchain-smoke.yml` completed successfully on PR head `f3635b7e6ed660d776b6cada899ae83cb23ad102`.

Run: https://github.com/riyas433554-dot/autopolis-royal-v3/actions/runs/46284092122
Artifact: https://github.com/riyas433554-dot/autopolis-royal-v3/actions/runs/46283874831/artifacts/15319790447

Verified outputs:
- Godot **4.4.1 stable**: headless project import and script execution; `GODOT_SMOKE_PASS`.
- Blender **4.0.2**, Eevee: generated a cube/camera/light scene and rendered a 320×240 PNG. Receipt SHA-256: `8a491ab7e47209a461c99a944be954d385b236f22bb9098214cbe4d28984904b`; PNG size 38,578 bytes.
- FFmpeg **6.1.1**: composited the Blender frame with a drawbox filter and encoded H.264 640×360 MP4; ffprobe assertions passed.
- Procedural SFX: **9 tests passed**; presets produce deterministic PCM WAV.
- Piper **1.8.0** CPU TTS: downloaded `en_US-lessac-medium`, synthesized narration and validated a non-empty WAV (102,444 bytes).

This proves these binaries/engines can execute on a disposable GitHub-hosted Ubuntu runner. It does **not** prove they are installed on Render, that a company agent can submit a job to this runner, or that private binary assets/results are transferred through the production task system. The generic media adapter remains unconfigured; no live Render service or production task was changed.

## Live Academy state — read-only Supabase check, 2026-11-29

- Academy lifecycle profiles: **1,999**
- Training lifecycle status: **0** currently training
- Enrolled training cycles: **1,999** (enrollment is not proof of completed practical training)
- Active company memberships: **17**
- Live fleet `target_capacity`: **650**
- `company_fleet_roster` table: absent; PR migration not applied.

Therefore the live Academy is enrolled but not currently executing practical training. The five-minute training workflow remains PR-branch-only and is not scheduled on `main`. No training request was dispatched and no production data was changed during this audit. Activation requires the readiness migration and workflow to be approved and moved to production; do not claim that all agents have studied until per-agent practical/evaluation records exist.

## Disposable migration integration test

The fleet migration was run against a fresh PostgreSQL 17 service using `tests/sql/academy-fleet-fixture.sql`, then verified by `tests/sql/academy-fleet-assertions.sql`. Run **46284685235** passed and emitted:

`ACADEMY_FLEET_MIGRATION_SMOKE_PASS | 2000 | 1480 | 520`

The fixture starts `agent_fleet_config.target_capacity=2054` to test safe constraint ordering. The live value was separately read as 650. The migration now normalizes capacity to 2000 before adding the stricter check. This test did not connect to or mutate the production Supabase project.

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
- No claim that Godot/Blender/FFmpeg/audio/voice binaries were executed on deployed Render workers; the isolated GitHub-runner smoke evidence is documented in the Tool capability audit.


## Render runtime follow-up and caption fallback — 2026-11-29

- Voice Studio live logs: TTS endpoint returned HTTP 200; standard ASR requests returned HTTP 404. The branch render worker now falls back to approximate SRT timing generated from the exact narration script when ASR fails or returns no captions. The callback QC receipt records `caption_source=script_fallback` and preserves `caption_error`; it does not label the generated timings as an ASR transcript. This code is branch-only and not deployed.
- The fallback is deterministic and word-count timed, not speech-aligned. It improves caption availability but is not a substitute for a real ASR service; production subtitle timing still needs a verified ASR provider or a proper forced-alignment pipeline.
- Render workspace configuration confirms voice and video services are on Free plans, auto-deploy is off, and the video worker follows `feat/autopolis-studio-implementation-order`. No Render settings, environment variables, service code or deployments were changed during this check.
- Caption fallback tests were first observed failing because `_script_captions` and `_caption_with_fallback` did not exist; the implementation was then added. Code HEAD `f2ca6b7ede51ff702f515f2862b81f24c5010081` passed Autopolis CI run `46286913394`, video worker tests + disposable PostgreSQL migration run `46286917133`, and media toolchain smoke run `46286917124`. Documentation follow-up HEAD `0e6fd51627e5d7ee6a3343a7776396272c57b7d8` passed Autopolis CI run `46287152794`.


## GitHub Actions ephemeral media queue — implementation on feature branch

- Branch implementation adds private autopolis_private.media_tool_jobs queue, atomic SKIP LOCKED lease claims, lease-token completion, expired-lease recovery, and company/task-scoped status reads. No production migration has been applied.
- API route /api/media-tool-worker uses its own MEDIA_TOOL_WORKER_TOKEN and is registered in the Render HTTP handler/auth-exemption list. It supports claim, job-scoped signed upload URLs, and completion receipts. Company agent status returns 1-hour signed downloads only for artifacts under that job's private object prefix.
- The GitHub Actions worker has a 30-minute scheduled fallback (schedule only activates from the default branch), can be manually dispatched, and queues request an immediate workflow_dispatch when the Render API has MEDIA_WORKER_GITHUB_TOKEN configured. One hosted runner uses four isolated Docker slots, at most three jobs per slot per run (12 total), each container capped at 3 GiB/1.5 CPU, no network, no Linux capabilities, read-only root FS, and only a per-job source/output mount. Runner token stays outside the container. Hosted Actions concurrency/minute quotas mean this is NOT a 50–100 simultaneous-agent pool.
- Supported sandbox actions in this implementation: Godot headless import/test/export, Blender validate/render/GLB export from a .blend or procedural .py scene source, Blender frame plus FFmpeg VFX encode, FFmpeg probe/transcode when a binary media input is actually present, and a deterministic original SFX WAV generator. Voice synthesis is deliberately not advertised by this worker; use the existing Voice Studio TTS service separately.
- Binary input attachment path is now implemented on the feature branch: the owner task runner UI uploads private .blend, video/audio, texture, GLB/GLTF, and project assets using per-file signed upload URLs; a storage-size confirmation marks them usable. The private asset table allows 10 files/task, 50 MB/file, 200 MB total. The worker claim API signs only confirmed task assets and the runner downloads them before the sandbox; FFmpeg probe/transcode can select exact attached input_paths. Godot text source remains 20 files/500 KB. ZIP is accepted as a private asset but is not automatically extracted; glTF external-file relative layout and multi-file texture pack import still need a folder-preserving upload option.

- Binary asset security: owner-token-only /api/media-tool-input route; metadata is private; upload is confirmed against Storage object size; worker receives short-lived signed downloads; signed URLs are host/path allowlisted on the runner controller; project code container has no network and receives no worker/storage credentials.
- Private outputs are uploaded via short-lived signed URLs into autopolis-media-tool-artifacts; job records store SHA-256, size, object path, result, and sandbox receipt. The API returns private 1-hour signed download links to the owning task/company only.
- Activation prerequisites, not completed: merge/deploy this feature after explicit approval; apply migration 20261129180000_github_media_worker_queue.sql; set MEDIA_TOOL_GITHUB_ACTIONS_ENABLED=true, MEDIA_TOOL_WORKER_TOKEN, and a fine-grained MEDIA_WORKER_GITHUB_TOKEN with repository Actions:write permission in the Render API environment (optional MEDIA_WORKER_GITHUB_REF must name a branch containing the workflow; default is main); add the exact same random worker token as the GitHub Actions repository secret MEDIA_TOOL_WORKER_TOKEN; then manually dispatch the workflow and verify one controlled SFX/Godot job plus private artifact download. No secret was created or configured here, no Render setting was changed, and no production job was dispatched.

- Queue preflight RPC is included: scheduled/manual worker checks for pending/expired jobs before building the large tool image, so an idle queue skips the expensive Docker image build and avoids burning free Actions minutes.

- Immediate workflow dispatch refs are allowlisted in the API to main and feat/autopolis-studio-implementation-order; arbitrary PR refs are rejected. A fine-grained GitHub token with repository Actions:write is required for immediate dispatch; otherwise queue jobs wait for the 30-minute fallback.
