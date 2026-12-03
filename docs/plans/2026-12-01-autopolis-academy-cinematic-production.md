# Autopolis Academy & Cinematic Production Implementation Plan

> **For agentic workers:** Use the host's available task-by-task implementation workflow. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a practical, auditable Academy training system and coordinated cinematic-production assessment that proves role skills with verifiable artifacts while preserving existing lifecycle and company-assignment safeguards.

**Architecture:** Add a versioned track/task catalog and a durable training job/evidence pipeline around the existing `/api/lifecycle` and Supabase lifecycle tables. Keep execution, evaluation, and lifecycle transitions separate; Academy passes remain interview-eligible only. Treat reversible temporary training for existing company workers as a separately gated follow-on because the current lifecycle RPC moves Academy agents to the Academy and cannot safely restore employed workers.

**Tech Stack:** Node.js ES modules, existing Vercel-style API handlers, Supabase Postgres/RPC migrations, Node built-in test runner (`node --test`), existing Python render worker/FastAPI and pytest for render-worker capability checks, GitHub Actions.

## Global Constraints

- Do not change production data, production Supabase schema, Render services, secrets, or deployment configuration without separate explicit approval.
- Do not modify or commit to `main`.
- Do not automatically hire Academy candidates, move workers between companies, publish content, or alter company membership.
- Do not create duplicate companies/buildings or rename existing companies.
- Preserve existing agent IDs, identities, company assignments, and roles unless a separately approved workflow explicitly changes them.
- Academy candidates and existing company workers must remain distinct populations.
- A practical task must produce a verifiable artifact or machine-verifiable execution evidence; written answers alone are insufficient.
- Execution and independent evaluation must be separate. Missing evidence, evaluator errors, and evaluator disagreement must never become a pass.
- Preserve the existing Academy -> training -> interview eligibility lifecycle. Hiring remains a separate explicit operation and continues to obey company membership limits.
- Existing-worker temporary training must not be enabled until reversible assignment snapshot/restore behavior is separately designed, tested and approved.
- GPU/render concurrency must respect measured capacity. Current evidence indicates one GPU render process at a time; assume one until proven otherwise.
- Publishing preparation must never publish content. Publishing jobs must target an explicit account/platform.
- Tool availability and cinematic quality claims require executable verification and reviewable evidence. Motion-graphics fallback must not be labelled photoreal cinematic generation.
- Protect service-role credentials; use least privilege; never put secrets in prompts, logs, artifacts or committed files.
- Do not blanket-enable RLS. Review consumers and policies before any RLS changes.
- Use TDD for every behavior change: record the focused failing test, implement the minimum behavior, and rerun the same test to green.
- Keep every task on a feature branch and commit only independently passing deliverables. No deployment or merge is included in this plan.

---

## Repository facts and existing interfaces

Observed on `main` at planning time:

- `package.json` defines `npm test` as `node --test`, `npm run lint` as ESLint, and `npm run build` as `tsc -b && vite build`.
- `api/lifecycle.js` exports the default API handler and contains the current AI training flow. `runAiTraining(agentId, track)` currently creates a text submission, asks an LLM to evaluate it, and calls `start_agent_training` / `complete_agent_training`.
- `POST /api/lifecycle` supports `run_training`, `train_next`, `start_training`, `complete_training`, `record_work`, and `hire`. `train_next` currently selects an Academy profile and accepts an optional track. If a company ID is supplied and the candidate passes, the handler may call `hire_lifecycle_agent`; the new design must not use that implicit path.
- `supabase/migrations/20261126000400_lifecycle_transitions.sql` defines Academy-only `start_agent_training`, `complete_agent_training`, `record_agent_work`, and `hire_lifecycle_agent`. Starting training changes the profile and agent building assignment to `agent-academy`. Completion passes at score >=80 and fewer than 10 mistakes, returning the candidate to interview eligibility, not a company.
- `supabase/migrations/20261126000700_ai_academy_assessments.sql` adds `submission`, `evaluation`, and `evaluator_model` to `agent_training_cycles`.
- `docs/agent-lifecycle.md` documents the existing lifecycle contract and hiring separation.
- Existing Node tests live under `tests/*.test.js` and use the built-in Node test runner. Python render-worker tests live under `render-worker/tests` and use pytest.
- Existing render-worker source is `render-worker/main.py`; its job queue is SQLite-backed and has an idempotency key. This does not prove the separate Academy queue is safe or that GPU concurrency can exceed one.
- Exact building/company IDs, candidate mapping, artifact storage policy, task formats/rubrics, and tool quotas remain verification gates; do not hardcode guessed IDs.

## Task 1: Read-only roster mapping and specialist track catalog

**Files:**
- Create: `api/academy-track-catalog.js`
- Create: `tests/academy-track-catalog.test.js`
- Create: `scripts/academy-roster-audit.js` (read-only report; proposed path)
- Modify: `docs/agent-lifecycle.md` only after behavior and lifecycle wording are agreed

**Interfaces:**
- Produces `getTrackForAssignment({ buildingSlug, department, role })` returning either `{ status: 'mapped', trackId, matchedBy }` or `{ status: 'needs_review', reason }`.
- Produces `listAcademyTracks()` returning the versioned track definitions.
- Consumes existing agent/lifecycle roster fields: agent ID, name, role, department, building slug and lifecycle status. The mapper must not mutate those records.

- [ ] **Step 1: Add the focused failing test**

Add table-driven tests for the five named video units and shared departments: Animation 1/anime, Animation 2/cartoon, Animation 3/movies, Casual & Content — Video Content 1/short-form, Casual & Content — Video Content 2/long-form, Publishing Center/social-nexus, VFX/CGI/Editing, Design Studio, Music Production, and Documentary & Archive. Assert known exact mappings only where the verified building slug/department values are available. Assert ambiguous, missing, conflicting, or unknown assignments return `needs_review`; assert no generic foundation track is silently selected as a specialist track.

- [ ] **Step 2: Verify the relevant failure**

Run: `node --test tests/academy-track-catalog.test.js`

Expected: the test initially fails because `api/academy-track-catalog.js` and the mapping contract do not exist.

- [ ] **Step 3: Implement the minimum behavior**

Create a pure, side-effect-free catalog with versioned track IDs and learning focus. Keep human-readable names separate from stable track IDs. Do not embed database numeric IDs. Add a read-only roster audit script that uses the existing Supabase client only to select records and emits counts plus unmapped/conflicting rows; it must not call RPCs or issue inserts/updates/deletes. Ensure output does not include tokens or sensitive secrets.

- [ ] **Step 4: Verify the focused pass**

Run: `node --test tests/academy-track-catalog.test.js`

Expected: all mapping, ambiguity, unknown-role and non-mutation contract tests pass.

- [ ] **Step 5: Run the affected integration check**

Run: `npm test`

Expected: the existing Node test suite and new catalog tests pass.

- [ ] **Step 6: Commit the passing deliverable**

```bash
git add api/academy-track-catalog.js tests/academy-track-catalog.test.js scripts/academy-roster-audit.js
git commit -m "feat: add read-only academy track mapping"
```

**Review gate:** review the read-only roster report and approve exact roster mappings before any training batch is queued.

## Task 2: Practical task definitions, evidence contract and independent assessment

**Files:**
- Create: `api/academy-task-catalog.js`
- Create: `api/academy-evidence.js`
- Create: `tests/academy-task-catalog.test.js`
- Create: `tests/academy-evidence.test.js`
- Modify: `api/lifecycle.js` only in the later integration task
- Create: `supabase/migrations/YYYYMMDDHHMMSS_academy_practical_evidence.sql` (proposed; timestamp assigned at implementation)
- Create: `supabase/tests/academy_practical_evidence.test.sql` (proposed; only if the repository adopts a local Postgres/Supabase test harness)

**Interfaces:**
- Produces `getTaskDefinition({ trackId, taskId, version })` returning task objectives, required artifact types, tool requirements, acceptance checks and rubric version.
- Produces `buildEvidenceRecord(input)` and `validateEvidenceForAssessment(evidence)`; invalid/missing required evidence returns a structured failure and cannot pass.
- Produces an evaluator result contract with per-criterion scores, mandatory-gate outcomes, evaluator model/version, artifact references and review state.
- Consumes verified track IDs from Task 1 and artifact references from the executor boundary. Artifact storage provider and retention are unresolved product decisions and must not be selected silently.

- [ ] **Step 1: Add the focused failing tests**

Test that each task definition is versioned and has required artifact types, mandatory checks and a rubric. Test valid evidence, missing artifact references, wrong task version, empty artifacts, failed tool execution, malformed evaluator criteria, score out of range, evaluator timeout, and evaluator disagreement. Assert all missing-evidence/error/disagreement cases produce `review_required` or `failed`, never `passed`. Assert secrets are not accepted as evidence fields.

- [ ] **Step 2: Verify the relevant failure**

Run: `node --test tests/academy-task-catalog.test.js tests/academy-evidence.test.js`

Expected: focused tests fail because the catalog and evidence contracts do not yet exist.

- [ ] **Step 3: Implement the minimum behavior**

Add versioned task definitions only after the artifact formats and track rubrics are approved. Keep executor output and evaluator output as separate inputs. Compute pass eligibility from mandatory checks plus approved rubric thresholds; never trust a free-form evaluator narrative as the pass decision. Persist immutable evidence metadata and artifact references, not secret contents. Design any migration as additive and service-role-only, with explicit RLS policies and rollback notes; do not apply it to production.

- [ ] **Step 4: Verify the focused pass**

Run: `node --test tests/academy-task-catalog.test.js tests/academy-evidence.test.js`

Expected: all evidence integrity, failure, disagreement and rubric contract tests pass.

- [ ] **Step 5: Run the affected integration check**

Run: `npm test && npm run lint`

Expected: Node tests and lint pass with no new warnings. If a local Supabase/Postgres harness is approved and configured, run the SQL migration tests against a disposable local database; do not substitute production for local testing.

- [ ] **Step 6: Commit the passing deliverable**

```bash
git add api/academy-task-catalog.js api/academy-evidence.js tests/academy-task-catalog.test.js tests/academy-evidence.test.js supabase/migrations supabase/tests
git commit -m "feat: define practical academy evidence contract"
```

**Review gate:** approve artifact formats, rubric thresholds, evidence retention, and storage/access policy before executor integration or migration application.

## Task 3: Durable Academy queue, leases, retries and bounded execution

**Files:**
- Create: `api/academy-job-queue.js`
- Create: `api/academy-job-executor.js`
- Create: `tests/academy-job-queue.test.js`
- Create: `tests/academy-job-executor.test.js`
- Create: `supabase/migrations/YYYYMMDDHHMMSS_academy_job_queue.sql` (proposed; timestamp assigned at implementation)
- Modify: `.github/workflows/academy-training.yml` only if that workflow is confirmed to exist on the feature branch and its scheduler/dispatch behavior is separately approved

**Interfaces:**
- Produces `claimAcademyJob({ workerId, now, leaseSeconds })`, `heartbeatAcademyJob({ jobId, leaseToken, now })`, `completeAcademyJob({ jobId, leaseToken, result })`, and `failAcademyJob({ jobId, leaseToken, error, retryable })`.
- Queue states: `queued`, `running`, `succeeded`, `failed`, `review_required`; transitions and terminal-state semantics must be enforced transactionally.
- Every claim returns a unique lease token; stale lease tokens cannot heartbeat, complete or overwrite a newer attempt.
- Executor consumes a claimed job and invokes a registered tool adapter with explicit resource class and timeout.

- [ ] **Step 1: Add the focused failing tests**

Test two concurrent claimers for the same queued job; exactly one can claim it. Test duplicate idempotency keys; repeated enqueue returns the existing job. Test stale/expired lease completion; it is rejected. Test bounded retries: transient failures requeue only within the configured limit, permanent failures become terminal, and exhausted retries remain inspectable. Test worker crash recovery, duplicate callbacks and stale workers attempting to overwrite a newer result. Test resource-class concurrency so GPU jobs serialize at capacity one while CPU-only jobs follow their separately approved limit.

- [ ] **Step 2: Verify the relevant failure**

Run: `node --test tests/academy-job-queue.test.js tests/academy-job-executor.test.js`

Expected: focused tests fail because Academy job queue/lease behavior does not exist.

- [ ] **Step 3: Implement the minimum behavior**

Implement atomic queue operations in transactional Postgres RPCs; do not implement multi-worker claiming with an unsafe read-then-update sequence. Use a unique idempotency key, lease token, lease expiry, attempt count and bounded retry policy. Use explicit worker/tool adapters, timeout and resource-class semaphores. Set GPU concurrency to one until a measured capacity test and separate approval justify a higher value. Persist structured error codes and attempt history without credentials.

- [ ] **Step 4: Verify the focused pass**

Run: `node --test tests/academy-job-queue.test.js tests/academy-job-executor.test.js`

Expected: all concurrency, idempotency, lease, retry, crash-recovery and resource-bound tests pass.

- [ ] **Step 5: Run the affected integration check**

Run: `npm test && npm run lint`

Expected: all Node tests and lint pass. Run migration/RPC tests against a disposable local Postgres/Supabase environment if that harness has been configured and approved.

- [ ] **Step 6: Commit the passing deliverable**

```bash
git add api/academy-job-queue.js api/academy-job-executor.js tests/academy-job-queue.test.js tests/academy-job-executor.test.js supabase/migrations
git commit -m "feat: add durable academy job queue"
```

**Review gate:** queue concurrency, retry limits, lease duration, GPU/CPU budgets and scheduler cadence must be approved before enabling scheduled execution or real model calls.

## Task 4: Lifecycle API integration and Academy-only pilot controls

**Files:**
- Modify: `api/lifecycle.js`
- Create: `tests/lifecycle-academy.test.js`
- Modify: `docs/agent-lifecycle.md`
- Modify: `.github/workflows/academy-training.yml` only after verifying its current branch contents and fixing its missing company/hiring assumptions; do not add `company_id` to the automated training workflow

**Interfaces:**
- Preserve the existing default handler and existing actions for backward compatibility.
- Add a separately named practical-training action that creates/claims a queued job and returns its job ID/state; it must not run the current generic text-only assessment as proof of practical competence.
- The worker pipeline consumes the job ID and returns evidence/evaluation references to the lifecycle adapter.
- Lifecycle adapter may call existing completion transition only after evidence validation and approved evaluator gates pass. It must not call `hire_lifecycle_agent`.
- Existing `run_training` and `train_next` behavior must not be silently repurposed until a compatibility/migration policy is approved.

- [ ] **Step 1: Add the focused failing tests**

Test owner authentication, invalid action handling, Academy-only candidate eligibility, specialist track mapping, queue submission response, duplicate submission idempotency, executor failure, missing evidence, review-required outcome, passing evidence -> interview eligibility, failed evidence -> retraining eligibility, and explicit proof that no path invokes `hire_lifecycle_agent` or changes company/building assignment. Include regression tests for existing `start_training`, `complete_training`, `record_work` and `hire` actions.

- [ ] **Step 2: Verify the relevant failure**

Run: `node --test tests/lifecycle-academy.test.js`

Expected: tests fail because the practical job API contract does not exist; existing action regression tests should establish current behavior before modifications.

- [ ] **Step 3: Implement the minimum behavior**

Add a narrow adapter around queue, evidence and existing lifecycle RPCs. Keep HTTP request parsing/auth separate from the task execution logic. For Academy-only pilot, candidate selection must be deterministic and track-aware; ambiguous mappings are skipped and surfaced for review. Never pass a company ID from the scheduler. Ensure failed execution does not accidentally leave an agent marked working indefinitely; record a recoverable job failure and restore the Academy agent's safe idle/queued state without changing company assignment. Keep current lifecycle hiring endpoint as a separate explicit owner action.

- [ ] **Step 4: Verify the focused pass**

Run: `node --test tests/lifecycle-academy.test.js`

Expected: practical training API tests pass and no automatic hiring or assignment mutation is observed.

- [ ] **Step 5: Run the affected integration check**

Run: `npm test && npm run lint && npm run build`

Expected: all Node tests, lint and frontend TypeScript/Vite build pass.

- [ ] **Step 6: Commit the passing deliverable**

```bash
git add api/lifecycle.js tests/lifecycle-academy.test.js docs/agent-lifecycle.md .github/workflows/academy-training.yml
git commit -m "feat: integrate evidence-based academy training"
```

**Review gate:** run the pilot first with synthetic/sandbox candidate records. Production Academy enrolment and scheduled model calls require separate explicit approval.

## Task 5: Existing-worker temporary training and exact assignment restoration — separate gated workstream

**Files:**
- Create: `api/academy-temporary-assignment.js` (proposed)
- Create: `tests/academy-temporary-assignment.test.js`
- Create: `supabase/migrations/YYYYMMDDHHMMSS_academy_temporary_assignments.sql` (proposed)
- Modify: `docs/agent-lifecycle.md`

**Interfaces:**
- Produces `beginTemporaryTraining({ agentId, trackId, reason, requestedBy })`, `restoreOriginalAssignment({ trainingAssignmentId, outcome })`, and `getTemporaryTrainingAssignment({ agentId })`.
- Assignment snapshot includes original building/company/department/role and assignment metadata. Restore is idempotent and conditional on the current temporary-assignment lease/version.
- This workstream must not share Academy candidate transitions or hiring operations.

- [ ] **Step 1: Add the focused failing tests**

Test exact snapshot and restore for successful completion, failure, cancellation and worker crash recovery. Test duplicate begin requests, two concurrent temporary assignments, changed roster during training, deleted/disabled company membership, restore called twice, and stale restore attempts. Assert company membership rows and company capacity are unchanged throughout.

- [ ] **Step 2: Verify the relevant failure**

Run: `node --test tests/academy-temporary-assignment.test.js`

Expected: tests fail because no reversible temporary-assignment contract exists.

- [ ] **Step 3: Implement the minimum behavior**

Use a separate assignment record and transactional RPCs. Snapshot original assignment before any temporary state change. Preserve company membership and capacity accounting; never call hiring. Restore only if the active assignment version still matches the training record. If the original roster has changed incompatibly, set a manual-review state and do not guess a destination. This workstream remains disabled until its data model, rollback behavior and operator recovery process receive separate approval.

- [ ] **Step 4: Verify the focused pass**

Run: `node --test tests/academy-temporary-assignment.test.js`

Expected: exact restore, idempotency, conflict and no-membership-mutation tests pass.

- [ ] **Step 5: Run the affected integration check**

Run: `npm test && npm run lint`

Expected: all Node tests and lint pass; local database RPC tests pass in a disposable test environment.

- [ ] **Step 6: Commit the passing deliverable**

```bash
git add api/academy-temporary-assignment.js tests/academy-temporary-assignment.test.js supabase/migrations docs/agent-lifecycle.md
git commit -m "feat: add reversible temporary academy assignments"
```

**Review gate:** this task is excluded from the initial Academy-only pilot. It requires its own design review and explicit approval before implementation or use.

## Task 6: Tool capability registry and production capstone verification

**Files:**
- Create: `api/production-tool-registry.js`
- Create: `api/production-capstone.js`
- Create: `tests/production-tool-registry.test.js`
- Create: `tests/production-capstone.test.js`
- Modify: `render-worker/main.py` only for a separately tested adapter/capability endpoint if the current API cannot provide the required evidence
- Create: `render-worker/tests/test_academy_capability.py` if Python worker changes are necessary
- Modify: `docs/video-rendering.md`

**Interfaces:**
- Produces `probeToolCapability({ toolId, environment })` with status `available_tested`, `installed_unverified`, `unavailable`, `access_limited`, or `degraded_fallback`, plus version, test timestamp, resource class and evidence reference.
- Produces `validateCapstoneHandoff({ stageId, inputs, outputs, checks })` and `evaluateCapstone({ handoffs, finalQc })`.
- Capstone stages: development, pre-production, performance, production, post-production, quality and publishing preparation. No publishing action is part of the capstone.

- [ ] **Step 1: Add the focused failing tests**

Test tool probe success, missing executable, permission denied, timeout, missing model/access quota, and fallback classification. Test that a motion-graphics render is classified as fallback rather than photoreal generation. Test missing handoff, invalid artifact reference, failed continuity/audio-sync/render-integrity/licensing check, and attempted publish action; each must block capstone acceptance.

- [ ] **Step 2: Verify the relevant failure**

Run: `node --test tests/production-tool-registry.test.js tests/production-capstone.test.js`

Expected: focused tests fail because the capability registry and capstone handoff validator do not exist.

- [ ] **Step 3: Implement the minimum behavior**

Probe only explicitly configured tools in a bounded, non-destructive way. Record executable/service version and representative test result. Verify Blender, Godot (where required), FFmpeg, ffprobe, compositing/VFX handlers, voice/SFX/music services, image/video models, artifact transfer and QC individually. Do not download large models or start expensive jobs during a capability probe. Serialize GPU rendering at one until a measured capacity test supports more. Capstone evaluation must require all mandatory handoffs, explicit artifact references and final QC; publishing preparation only emits package metadata and platform variants.

- [ ] **Step 4: Verify the focused pass**

Run: `node --test tests/production-tool-registry.test.js tests/production-capstone.test.js`

Expected: all capability status, fallback classification, handoff and final QC tests pass.

- [ ] **Step 5: Run the affected integration check**

Run: `npm test && npm run lint && pytest -q render-worker/tests`

Expected: Node and Python tests pass. If no Python worker files changed, the Python suite is a regression check, not evidence of GPU/model availability.

- [ ] **Step 6: Commit the passing deliverable**

```bash
git add api/production-tool-registry.js api/production-capstone.js tests/production-tool-registry.test.js tests/production-capstone.test.js render-worker docs/video-rendering.md
git commit -m "feat: verify production tools and capstone handoffs"
```

**Review gate:** capstone pilot size, duration, asset-rights policy, human final-QC owner and resource budgets must be approved before any real multi-company production run.

## Unresolved product and operational decisions

These decisions materially affect task schemas, storage, rollout or observable behavior and must be answered before the corresponding task begins:

1. **Roster source of truth:** confirm the exact table/columns and canonical building slugs for the five video units and shared departments; the read-only audit must report unmapped candidates before catalog mappings are finalized.
2. **Task artifacts:** approve concrete output formats and minimum artifact set for each track (for example, source project, rendered preview, audio stems, storyboard and QC report).
3. **Rubrics:** approve per-track criteria, mandatory gates, score thresholds and human-review boundary. The current generic 80/10 lifecycle threshold is not automatically sufficient for practical production.
4. **Evidence storage:** choose Supabase Storage or another existing store, retention duration, access model, maximum artifact size and deletion policy.
5. **Queue policy:** approve lease duration, heartbeat interval, retry count/backoff, CPU concurrency, GPU concurrency, priority classes and scheduler cadence.
6. **Evaluator policy:** decide which evaluator model(s) are permitted, whether independent models are required, and who reviews borderline/disputed assessments.
7. **Pilot cohort:** approve number of Academy candidates and track order only after the roster audit; no 1,999-candidate batch starts automatically.
8. **Tool budget:** confirm available model endpoints/quotas and per-job cost ceilings. No model download, paid API call or large render should be started without budget confirmation.
9. **Capstone:** approve film length, style, language, asset licensing policy, delivery formats and final acceptance owner.
10. **Existing-worker training:** approve a separate reversible-assignment design before any company worker is moved into a training state.
11. **Deployment:** production migration application, Render environment changes, workflow activation, deployment, hiring, assignment mutation and publishing each remain separate approval gates.

## Verification commands

Run from repository root:

```bash
npm test
npm run lint
npm run build
pytest -q render-worker/tests
```

Expected outcomes: all Node tests pass; ESLint reports no new errors; TypeScript/Vite build succeeds; Python worker tests pass. Run focused test commands listed in each task before the full suite. SQL/RPC integration tests must use a disposable local database or isolated test project, never the production project.

## Execution boundary

This plan is a planning artifact only. It does not authorize code implementation, production migrations/writes, Render configuration/deployment, workflow activation, real model calls, Academy batch enrolment, existing-worker reassignment, hiring, or publishing. Implementation must begin only after the user approves the task scope and resolves the decisions that affect the first selected task.
