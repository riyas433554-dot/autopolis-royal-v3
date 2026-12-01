# Autopolis Academy & Cinematic Production Design

**Date:** 2026-12-01  
**Status:** Approved design; implementation not yet authorized  
**Repository:** `riyas433554-dot/autopolis-royal-v3`  
**Design branch:** `spec/academy-cinematic-production`

## 1. Goals

Build a practical, auditable training and production-readiness system for Autopolis Royal V3. Academy candidates and eligible existing workers should demonstrate role-specific skills through real production artifacts and independent quality checks. A written AI-generated answer or generic quiz alone is not evidence of production competence.

The training program culminates in a collaborative short-film exercise spanning creative, production, post-production, quality, and publishing functions.

## 2. Explicit non-goals and safety boundaries

- Do not change production data, production Supabase schema, Render services, secrets, or deployment configuration as part of this design/specification stage.
- Do not modify or commit to `main`.
- Do not automatically hire Academy candidates, move workers between companies, publish content, or alter company membership.
- Do not create duplicate companies/buildings or rename existing companies.
- Do not claim a tool is available or a render is cinematic-quality without executable verification and reviewable evidence.
- Do not treat a local motion-graphics fallback as equivalent to photoreal text-to-video.
- Preserve existing agent IDs, identities, company assignments, and roles unless a separately approved workflow explicitly changes them.

## 3. Existing company training tracks

Training tracks map to existing organizations; they are not new organizations.

| Existing unit | Training focus |
|---|---|
| Animation 1 | Anime production: visual language, character acting, storyboarding, animation, compositing and delivery |
| Animation 2 | Cartoon production: stylized design, timing, expressive animation, backgrounds, sound and delivery |
| Animation 3 | Movies: screenplay, cinematic shot design, continuity, scene production, editing and finishing |
| Casual & Content — Video Content 1 | Short-form/social video, hooks, pacing, captions, aspect ratios and platform delivery |
| Casual & Content — Video Content 2 | Long-form/creator video, narrative structure, editing, audio, chapters and delivery |
| Publishing Center (`social-nexus`) | Platform-specific packaging, thumbnails, metadata, scheduling, distribution preparation and analytics |
| VFX / CGI / Editing | 3D/VFX workflows, compositing, CGI, editing, render management and technical QC |
| Design Studio | Storyboards, character/environment design, visual development and art direction |
| Music Production | Voice, narration, SFX, music, mixing, loudness and audio delivery |
| Documentary & Archive | Research, factual verification, archival asset provenance, citations and documentary editing |

Other existing departments may contribute where their current roster and skills justify it. The system must discover actual building/department/role assignments rather than assume that every agent belongs to one of the units above.

## 4. Training lifecycle

### 4.1 Candidate discovery and assignment

- Read each candidate's current lifecycle status, agent identity, assigned building, department and role.
- Select a specialist track from verified roster metadata and role requirements.
- Retain the original assignment as immutable training context.
- If mapping is ambiguous or conflicting, mark the candidate for manual mapping; do not silently assign a generic specialist track.
- Keep Academy candidates distinct from existing company workers.

### 4.2 Practical task and evidence

Each track defines:
- learning objectives and prerequisites;
- one or more practical tasks;
- required deliverables and accepted formats;
- tool requirements and allowed fallback paths;
- objective acceptance checks;
- evaluator rubric and minimum score;
- failure categories and targeted remediation.

A task must cause a real tool/workflow execution or produce a verifiable artifact. Text-only explanations can supplement, but cannot replace, required production evidence.

Evidence records should identify the agent, track and task version; artifact references/checksums where available; tool and model versions; execution status; evaluator identity/model; rubric scores; QC results; timestamps; and failure reasons. Secrets and private account tokens must never be copied into evidence.

### 4.3 Independent assessment and retry

- Separate task execution from evaluation.
- Evaluate against the track rubric and inspect artifacts where the format permits.
- Record per-criterion results, not only one aggregate score.
- A pass requires all mandatory gates plus the configured score threshold.
- Failed or incomplete tasks remain failed/incomplete; they cannot be marked passed because an LLM returned a positive narrative.
- Retraining should target failed criteria and retain prior attempt history.
- Evaluator disagreement or unavailable evidence should produce a review-needed state, not an automatic pass.

The existing lifecycle currently has Academy -> training -> interview eligibility on pass, and a separate hiring action. The implementation must preserve that separation and reconcile any new evidence states with the current lifecycle contract before changing behavior.

## 5. Existing-worker temporary training and return

The current lifecycle start-training transition is Academy-oriented and moves an agent's building assignment to the Academy. It is not sufficient for temporarily training an already-employed worker.

A separate, explicitly reversible training assignment mechanism is required before existing workers can participate. It must:
- snapshot original building, company, department, role and relevant assignment metadata;
- record the temporary training assignment and reason;
- prevent concurrent or duplicate temporary assignments;
- preserve the original company membership and capacity accounting;
- restore the exact original assignment on completion, cancellation, or recoverable failure;
- make restoration idempotent and auditable;
- never invoke hiring or membership transfer as a side effect.

Until this mechanism is designed, tested and approved, existing company workers may only participate in read-only learning or sandbox exercises that do not mutate their assignment or lifecycle status.

## 6. Collaborative short-film assessment

The capstone is a coordinated production exercise with explicit handoffs:

1. **Development:** research/brief, concept, screenplay and production plan.
2. **Pre-production:** storyboard, shot list, character/environment design, art direction and asset provenance.
3. **Performance:** voice acting, narration, dialogue and performance direction.
4. **Production:** animation or live-action-style scene creation; Blender/3D, VFX and CGI where appropriate.
5. **Post-production:** editing, compositing, FFmpeg processing, SFX, music and sound mixing.
6. **Quality:** continuity, visual defects, audio-video sync, render integrity, factual checks where applicable, rights/licensing and delivery specifications.
7. **Publishing preparation:** platform variants, thumbnails, metadata, captions and distribution package.

Each handoff must have an owner, input artifact references, acceptance criteria, output references and a recorded result. The capstone must not be treated as successful if mandatory stages are skipped or merely described.

## 7. Tool capability verification

Before a track depends on a tool, verify the exact executable/service, version, invocation path, permissions, required assets/models, resource limits and a small representative test.

Initial verification targets include:
- Blender;
- Godot where interactive/real-time production is required;
- FFmpeg and ffprobe;
- VFX/CGI/compositing handlers;
- image/video generation models and their actual access limits;
- voice, SFX and music generation/processing;
- storage, artifact transfer and visual/audio QC.

A tool registry should distinguish at least: available-and-tested, installed-but-unverified, unavailable, access-limited, and degraded/fallback. Do not infer tool readiness from a dependency name or documentation alone.

A local FFmpeg motion-graphics renderer is a valid fallback for suitable tasks, but it must be labelled accurately and must not be represented as photoreal cinematic generation.

## 8. Queueing, concurrency and reliability

- Training jobs require durable state, unique job identity, idempotency and duplicate-run protection.
- Claim/lease transitions must be atomic or otherwise protected against concurrent workers.
- Retry only transient failures; preserve attempt history and use bounded retry/backoff.
- Permanent failures, exhausted retries and evaluator errors must remain visible and recoverable.
- Bound concurrency by model/API limits, worker capacity, storage throughput and GPU resources.
- Current render-worker evidence indicates one GPU render process at a time; do not assume parallel GPU rendering until capacity is independently measured.
- Training and render queues must not starve interactive or higher-priority production work.
- A stale worker must not overwrite a newer result.

## 9. Publishing Center integration

Publishing Center participates as a production function, but training completion must not publish anything. Publishing preparation should generate platform-specific deliverables and validate them. Actual publishing remains governed by the existing publishing policy and account-specific job selection.

Distribution tasks must bind to an explicit destination account/platform rather than selecting an arbitrary first connected account. Multi-account behavior requires separate verification.

## 10. Architecture boundaries and data flow

Proposed logical components:

- **Roster mapper:** reads verified roster/lifecycle metadata and proposes a track.
- **Training planner:** resolves objectives, task version, prerequisites and required tools.
- **Job queue/claim service:** owns durable job identity, lease, retries and concurrency.
- **Task executor:** runs the approved task in an isolated execution environment.
- **Artifact/evidence store:** stores outputs and immutable references/metadata.
- **Independent evaluator:** scores artifacts against versioned rubrics.
- **Lifecycle adapter:** translates verified outcomes into permitted lifecycle transitions.
- **Assignment restoration service:** handles temporary worker training only after separately approved design and tests.
- **Production coordinator:** manages capstone handoffs and final QC.
- **Tool registry:** reports tested capability and resource constraints.

Data flow: roster snapshot -> track/task plan -> queued job -> leased execution -> artifact/evidence capture -> independent evaluation -> review/pass/fail state -> permitted lifecycle action. Each transition must be auditable.

Do not introduce production schema changes until table ownership, RLS, service-role boundaries, retention, artifact storage and migration/rollback strategy have been reviewed.

## 11. Security and data governance

- Service-role credentials remain server-side and are never included in prompts, logs or artifacts.
- Training executors receive least-privilege, short-lived credentials and scoped repository/storage access.
- Treat agent-generated content and external assets as untrusted input.
- Validate file types, size limits and artifact paths; prevent path traversal and secret exfiltration.
- Preserve copyright/licensing provenance for music, voices, footage, fonts and generated assets.
- Review existing RLS-disabled public tables as a separate security workstream; do not blanket-enable RLS without mapping consumers and access policies.

## 12. Acceptance criteria

1. Every enrolled candidate has a traceable roster snapshot, role-specific track and versioned task.
2. Practical tasks produce inspectable artifacts or machine-verifiable execution evidence.
3. Independent evaluation records per-criterion scores and failure reasons.
4. Missing evidence, tool errors and evaluator disagreement cannot become a pass.
5. Retries are bounded, idempotent and preserve attempt history.
6. Concurrent workers cannot claim or finalize the same job inconsistently.
7. Academy passes create eligibility only; no implicit hiring or company assignment.
8. Existing-worker assignment restoration is exact and idempotent before temporary workforce training is enabled.
9. GPU concurrency respects measured capacity.
10. Publishing preparation never triggers publishing by itself.
11. Tool availability claims are backed by executable verification.
12. Capstone acceptance includes all required handoffs and final QC evidence.
13. Automated tests cover success, failure, retries, duplicate jobs, stale leases, authorization, restoration, hiring boundaries and publishing boundaries.

## 13. Rollout strategy

1. Read-only roster and tool-capability audit.
2. Isolated prototype of one specialist track with synthetic/sandbox candidates.
3. Queue/evidence/evaluator tests and failure injection.
4. Academy-only limited pilot with no automatic hiring.
5. Separate design and implementation of reversible existing-worker training.
6. Capstone pilot with a small cross-company team.
7. Expand tracks and concurrency only after measured capacity and quality gates pass.

Every stage requires a reviewable report. Production schema changes, deployment, hiring, assignment changes and publishing require separate explicit approval.

## 14. Known implementation constraints

- The existing lifecycle `train_next` path currently selects an Academy candidate and defaults to a foundation/strict-level track unless a specialist track is supplied.
- The current workflow described in the existing draft PR does not provide `company_id`; therefore it cannot be assumed to perform hiring. This design explicitly avoids automatic hiring.
- Existing lifecycle completion currently marks a passing candidate interview-eligible; hiring is a separate operation with its own constraints.
- Existing lifecycle transitions do not provide a reversible temporary training path for company workers.
- Existing tool availability and full cinematic generation quality have not yet been established by end-to-end tests.
- The render worker's GPU concurrency must be treated as one-at-a-time until proven otherwise.

## 15. Decisions required before implementation

These are implementation gates, not assumptions:
1. Verify exact company/building IDs and roster mappings for the five video units and shared production departments.
2. Define track-specific artifact formats, rubrics and thresholds with real sample tasks.
3. Choose artifact storage location, retention and access policy.
4. Define the reversible temporary-worker assignment data model and recovery semantics.
5. Verify the exact available executors/models/tools and their quotas.
6. Decide how human review is requested for evaluator disagreement and borderline results.
7. Define capstone scope, duration, asset rights policy and final acceptance owner.
8. Define measured resource budgets and queue priorities before enabling concurrency.

## 16. Current approval boundary

This document records the approved Option B design. It does **not** authorize implementation, production database writes/migrations, Render changes/deployments, changes to `main`, hiring, assignment changes, or publishing. The next step is user review of this written specification. After approval, create a repository-aligned implementation plan and obtain approval for implementation scope separately.
