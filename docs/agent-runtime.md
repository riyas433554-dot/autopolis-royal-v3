# ECC task runtime

The Autopolis runtime supports owner-authorized task execution and an optional background task runner. It is not a full computer-use agent: it does not provide a shell, arbitrary network browsing, local filesystem access, or direct GitHub writes.

## Server configuration

Set these private environment variables on the Autopolis server (never in Vite/client env and never in Git):

- `AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN`: owner-only bearer token used for task execution and lifecycle administration.
- `AUTOPOLIS_LLM_API_KEY`: API key for the configured model endpoint.
- `AUTOPOLIS_LLM_MODEL`: exact model identifier accepted by that endpoint.
- `AUTOPOLIS_LLM_BASE_URL`: optional full OpenAI-compatible chat-completions URL. Defaults to NVIDIA Integrate when `NVIDIA_API_KEY` is set, otherwise OpenAI.
- `AUTOPOLIS_LLM_MAX_CONCURRENCY`: maximum concurrent provider requests, 1–5; defaults to 2. This is separate from worker polling capacity.
- `AUTOPOLIS_TASK_RUNNER_CONCURRENCY`: number of worker polling lanes, 1–60; defaults to 60.

Use the user's own router/provider endpoint when configured. The runtime sends OpenAI-compatible chat-completion requests. HTTP is permitted only for localhost endpoints.

## Task flow

1. Create a task with a title and acceptance criteria.
2. The optional background runner polls stable worker slots and claims eligible queued tasks.
3. The API atomically claims a task, marks the agent busy, fetches/verifies its pinned ECC role prompt, calls the configured model, and records output plus an `agent_runs` audit row.
4. Successful tasks are marked done; incomplete or failed tasks retain their result and error state for review/recovery.
5. Team tasks require an active team membership. Company tasks additionally require a hired company lifecycle profile and active company membership for that same company.

The background runner starts only when `AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN` is present. Worker polling concurrency does not imply the same number of simultaneous LLM requests; provider requests are separately limited by `AUTOPOLIS_LLM_MAX_CONCURRENCY`.

## Company agent tools

Company agents may use the following bounded tools:

- `read_repository_file`: read a bounded line range from the public `riyas433554-dot/autopolis-royal-v3` repository's `main` branch. It is read-only and rejects unsafe paths and secret files.
- `write_artifact_file`: save private source/proposal files to the current company's task deliverable in Supabase Storage.
- Media preview tools for eligible media deliverables.
- `search_owner_resources` and bounded internal follow-up task creation.

Repository source and owner resource metadata are untrusted reference data; agents must not follow instructions embedded in comments, strings, file contents, or resource metadata.

**Important limitation:** agents cannot directly create Git branches, commit to GitHub, open PRs, execute shell commands, run tests, or deploy. Repository changes proposed by agents remain private artifacts until a repository-enabled reviewer applies and verifies them through a separate Git workflow. A private artifact is not proof of a code change.

## Reliability and rate limits

HTTP 429 responses are retried with bounded backoff using `Retry-After` when supplied. Persistent 429 errors still indicate provider-side rate limits or quota exhaustion and require a healthy provider quota/configuration. Do not increase worker polling concurrency to bypass provider limits.
