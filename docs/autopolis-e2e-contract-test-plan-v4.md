# Autopolis E2E Contract Test Plan — Production-Aligned v4

## Actual production path

1. Render starts server.js and createTaskRunner.
2. The task runner sends POST /api/agent-run with action=run_next and worker_id.
3. api/agent-run.js filters queued tasks by worker_slot before ordering/limit.
4. The API calls Supabase RPC claim_agent_task to atomically claim the task and agent, increments attempts, and sets the lease token/expiry.
5. The API inserts an agent_runs record, executes the agent, then finalizes the task/run.
6. Worker 0 runs recover_stale_agent_tasks and monitor_agent_team_failures before selecting work.
7. GitHub Actions runs CI/executor workflows; Vyom Android consumes the supported client/media paths.

No Redis, BullMQ, Celery, or production vector database is part of this path.

## Verified database objects

- public.tasks: status, attempts, team_id, worker_slot, assigned_agent_id, claimed_agent_id, lease_expires_at, lease_token.
- public.agent_runs: task_id, agent_id, status, error, started_at, completed_at.
- public.agent_team_members: team_id, agent_id, team_role, is_active.
- public.agent_team_failures: team_id, task_id, failed_agent_id, replacement_agent_id, attempt_number, status, reason.
- RPCs: claim_agent_task, release_agent_task, recover_stale_agent_tasks, monitor_agent_team_failures.

## Unit tests using actual modules

Import createTaskRunner from task-runner.js and the actual exports from team-dispatch.js. Do not build a second task runner with unrelated state/lane/version fields.

Recommended tests:

- runner_start_launches_60_stable_worker_ids
- runner_tick_sends_expected_worker_id
- runner_caps_concurrency_at_60
- worker_0_query_includes_null_and_zero_slots
- worker_n_query_filters_exact_slot_before_limit
- invalid_worker_id_never_falls_back_to_worker_0
- only_worker_0_runs_global_maintenance
- legacy_null_slot_is_only_visible_to_worker_0

The merged test/team-dispatch.test.js covers the lane filter, invalid IDs, 60 slots, legacy NULL routing, and single-maintenance-worker behavior. The existing test/task-runner.test.js covers 60 concurrent ticks and stable worker IDs.

## Disposable-Supabase integration tests

These must use a disposable database, never production:

- claim_agent_task_two_workers_one_task_only_one_claims
- claim_agent_task_busy_agent_rejected
- claim_agent_task_increments_attempts_and_sets_10m_lease
- release_agent_task_requires_matching_agent_and_lease_token
- recover_stale_agent_tasks_marks_expired_running_task_error
- recover_stale_agent_tasks_marks_agent_run_failed
- monitor_agent_team_failures_requeues_with_active_replacement
- monitor_agent_team_failures_exhausts_at_attempts_three
- monitor_agent_team_failures_skips_locked_task
- monitor_agent_team_failures_does_not_duplicate_task_attempt_record
- monitor_agent_team_failures_no_replacement_leaves_task_error

## 502 and finalization tests

- Mock the fetchImpl used by createTaskRunner to return HTTP 502; assert the runner reports the error and does not itself mutate Supabase.
- Separately test the API's failure-finalization path with a disposable Supabase fixture. Do not assume a 502 from the agent endpoint has no database side effects: the API may persist a failed run/task before returning the response.
- Assert final task status, attempt count, lease cleanup, agent status, and agent_runs status together.

## Media/video routing tests

- Test the actual resolveVideoTaskInputs and video-render queue/acceptance modules.
- Verify missing connected YouTube account/reference URL returns the documented 409/validation response.
- Verify accepted render jobs persist through the existing Supabase queue and Render worker path.
- Keep Android media transfer and game-preview acceptance as separate contract suites.

## Known test boundaries

- Unit tests use mocked Supabase query builders and Node built-ins.
- Claim race, lease expiry, monitor row locking, and ledger persistence require disposable Supabase.
- Render deploy and GitHub Actions executor tests should use staging/test identifiers, not production mutations.
- No test plan is evidence of execution; report test results only after a workflow or local run provides output.
