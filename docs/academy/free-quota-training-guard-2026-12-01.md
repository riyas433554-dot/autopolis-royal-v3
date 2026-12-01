# Academy free-quota training guard — 2026-12-01

## Live baseline (read-only)
At the latest snapshot, 1,999 agent lifecycle profiles were `academy` and all 1,999 training cycles had status `enrolled`; no active/completed training cycle was present in that status aggregation. This is not evidence that the Academy scheduler is running.

## Hard no-cost rule
Academy practicals now call `getLlmConfig({ academyFreeOnly: true })`. This route:
- only accepts provider entries whose access tag is explicitly quota-limited/free/trial;
- requires exact `AUTOPOLIS_ACADEMY_FREE_MODELS` JSON allowlist entries in `provider:model` form;
- ignores general agent-model assignments, so a paid assignment cannot override the free-only Academy route;
- uses the same allowlisted model for submission and evaluation; it does not use a separate evaluator model;
- fails before claiming a training cycle or calling the model if the free allowlist is absent or invalid.

Example environment value (example only; the actual provider/model must be verified free in the owner's account):
`AUTOPOLIS_ACADEMY_FREE_MODELS=["provider-name:exact-model-id"]`

A free-tier quota can still rate-limit or temporarily fail. Such a failure must not trigger a paid fallback.

## Scheduler guard
The Academy GitHub Actions workflow is bounded to one worker, a 20-minute job timeout, and a 30-minute schedule. Scheduled runs remain disabled unless repository variable `AUTOPOLIS_ACADEMY_FREE_ONLY=true` is explicitly set. Manual dispatch requires the `free_only` checkbox. The workflow still requires the existing lifecycle admin secret.

## Activation requirements
- PR #39 and its prerequisite lifecycle/API branches are still Draft/unmerged.
- Production Render route `/api/lifecycle` and lifecycle admin token must exist before the scheduler can work.
- Production environment must have a verified free-tier provider key and exact model access tag/allowlist.
- No model/provider has been assumed free from its name alone.
- No scheduler was triggered and no production training row was changed during this work.

## Acceptance evidence
A training cycle counts as complete only after the live lifecycle API returns a validated submission, independent evaluation, and persisted completion/promotion/hiring result. Workflow dispatch, queue claim, or model response alone is not completion.
