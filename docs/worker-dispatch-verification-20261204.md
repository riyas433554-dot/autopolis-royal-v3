# Autopolis Worker Dispatch — Live Verification

**Verified:** 2026-12-04  
**Repository:** riyas433554-dot/autopolis-royal-v3  
**Merged worker-lane fix:** ba871c8655976a2733e51e9a62e0e2350f06ce6f  
**Runtime:** Render autopolis-royal-v3, one free instance

## 1. Runtime configuration

- task-runner.js defaults to 60 workers and clamps configured concurrency to 1..60.
- server.js reads AUTOPOLIS_TASK_RUNNER_CONCURRENCY, defaulting to 60.
- Render environment variable has been explicitly set to AUTOPOLIS_TASK_RUNNER_CONCURRENCY=60.
- Each worker sends POST /api/agent-run with action=run_next and a stable worker_id in 0..59.
- This is 60 worker slots/loops, not a guarantee of 60 successful LLM completions. Render's single free instance, provider quotas and task eligibility still constrain throughput.

## 2. Dispatch and queue filtering

- selectTasksForWorker accepts integer worker IDs 0..59 only.
- A legacy task with worker_slot IS NULL is eligible only for worker 0.
- filterTasksByWorkerSlot applies the slot filter in the Supabase query before ordering and LIMIT 100:
  - worker 0: worker_slot IS NULL OR worker_slot = 0
  - worker 1..59: exact worker_slot = worker_id
  - invalid worker ID: impossible worker_slot = -1 filter
- This fixes the previous global-first-100 starvation problem where a worker filtered its lane only after receiving the same global queue page.
- Only worker 0 runs recover_stale_agent_tasks and monitor_agent_team_failures, avoiding 60 duplicate global-maintenance RPCs per poll cycle.

## 3. Live database constraints

Verified in the live Supabase schema:

- public.tasks.worker_slot is constrained by tasks_worker_slot_range: NULL or 0..59.
- public.tasks.attempts is non-negative.
- public.agent_team_members uses team_id, agent_id, team_role, is_active; roles are lead, failure_detector, specialist.
- public.agent_team_failures has a unique constraint on (task_id, attempt_number); status is limited to requeued or exhausted.
- No placeholder tables such as agent_tasks, agent_failures, or team_members are used in the live schema.

## 4. Atomic claim contract

The live public.claim_agent_task(p_task_id, p_agent_id, p_agent_name, p_lease_token, p_now) function:

1. Atomically marks an eligible agent busy.
2. Updates a task only when its status is still queued.
3. Changes the task to running, increments attempts, sets claimed_agent_id, a unique lease token, and a 10-minute lease expiry.
4. If the task was already claimed, it releases the agent back to idle and returns claimed=false.
5. The API then creates an agent_runs row. If that insert fails, release_agent_task requeues the task using the matching agent and lease token.

This is the production claim path; do not substitute a separate in-memory state machine with invented state/lane/version columns.

## 5. Failure and stale-lease recovery

### Stale leases

recover_stale_agent_tasks(p_now) selects running tasks whose lease_expires_at < p_now, then:

- sets task status to error
- clears claimed agent and lease fields
- marks matching agent_runs as failed
- returns the agent to idle when its current-task marker matches

### Team failure monitor

monitor_agent_team_failures(p_now):

- scans team tasks in error/failed with no failure record for the current attempt
- locks task rows with FOR UPDATE SKIP LOCKED
- if attempts >= 3, records an exhausted failure row
- otherwise selects an active team member whose agent status is idle/active/available/error, excluding the last failed agent
- requeues the task and records a requeued failure row with ON CONFLICT (task_id, attempt_number) DO NOTHING

**Observed design gap:** if attempts are below 3 but no eligible replacement exists, the function leaves the task in error/failed and writes no failure record. It can be reconsidered on a later maintenance pass, but there is no explicit waiting-for-agent state. Do not mark such a task complete.

**Scheduling caveat:** worker 0 performs maintenance before its task run. If worker 0 is occupied by a long task, maintenance waits until its next poll. A separate maintenance loop/endpoint would remove this coupling if it becomes operationally significant.

## 6. Exact live verification queries

~~~sql
-- Worker-slot constraint
SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid = 'public.tasks'::regclass
  AND conname = 'tasks_worker_slot_range';

-- Actual slot/status distribution
SELECT worker_slot, status, count(*)::int AS tasks
FROM public.tasks
GROUP BY worker_slot, status
ORDER BY worker_slot, status;

-- Worker 0 queue, including legacy NULL slots
SELECT id, status, worker_slot, attempts
FROM public.tasks
WHERE status = 'queued'
  AND (worker_slot IS NULL OR worker_slot = 0)
ORDER BY created_at
LIMIT 100;

-- Worker N queue (bind :worker_id to an integer 1..59)
SELECT id, status, worker_slot, attempts
FROM public.tasks
WHERE status = 'queued'
  AND worker_slot = :worker_id
ORDER BY created_at
LIMIT 100;

-- Failure/retry ledger
SELECT task_id, attempt_number, failed_agent_id, replacement_agent_id, status, reason
FROM public.agent_team_failures
ORDER BY created_at DESC
LIMIT 100;

-- Current failed team tasks with exhausted retry count
SELECT id, title, team_id, worker_slot, attempts, status, error
FROM public.tasks
WHERE team_id IS NOT NULL
  AND status IN ('error', 'failed')
  AND attempts >= 3
ORDER BY created_at;
~~~

## 7. Verification status

- Local Node 22 worker-dispatch tests: 11/11 passed.
- Autopolis Build Verify for the merged worker-lane code: passed, including focused lint and production build.
- Video render worker tests: passed.
- Autopolis CI unit tests and worker tests passed; its full-repository lint step still fails on existing repository-wide lint debt. This is not reported as a green full CI run.
- Render deployment for merged worker-lane commit ba871c reached live. The explicit concurrency-60 environment update triggered follow-up deployment dep-dc99nhd9el5s73b2ugng for main commit 6af611c, which also reached LIVE; app logs confirmed the server and autonomous task runner started.

**Status:** worker-lane code is merged and deployed; environment-variable redeploy is pending final live confirmation.
