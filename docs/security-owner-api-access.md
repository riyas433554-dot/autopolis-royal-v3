# Owner API access

The task, dispatch, and lifecycle-read APIs use a server-verified Supabase session and an explicit owner allowlist.

## Required server-side configuration

Set one of these on the server-side Autopolis API runtime (never use a VITE_ or NEXT_PUBLIC_ prefix):

- AUTOPOLIS_OWNER_USER_IDS — comma-separated Supabase Auth user UUIDs. Preferred.
- AUTOPOLIS_OWNER_EMAILS — comma-separated email addresses. Email access is granted only when Supabase reports the email as confirmed.

Find the UUID in Supabase Dashboard → Authentication → Users. Copy the owner account's UUID exactly. Do not use a project ID or service-role key.

If neither allowlist is configured, Supabase-session requests fail closed with HTTP 503. A valid signed-in account that is not allowlisted receives HTTP 403. Missing/expired sessions receive HTTP 401.

## Existing internal token compatibility

AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN remains server-side and continues to be accepted by /api/tasks for existing owner-triggered task actions and internal workflows. /api/dispatch and lifecycle GET do not accept this token. Existing lifecycle POST and agent-run token checks are unchanged.

Do not put the internal token in a URL, source file, build-time frontend variable, or chat message.

## Routes covered by this change

- /api/tasks: all non-OPTIONS methods require an allowlisted owner session or the existing internal lifecycle token.
- /api/dispatch: all non-OPTIONS methods require an allowlisted owner Supabase session.
- /api/lifecycle GET: requires an allowlisted owner Supabase session. POST keeps its existing internal-token contract.

The browser API client adds the current Supabase access token automatically when the caller has not explicitly supplied an Authorization header. Explicit headers (including the lifecycle token) are preserved.

## Rollout checklist

1. Configure the owner allowlist on the API runtime.
2. Verify the owner can sign in and read Tasks, Dispatch Inbox, and Agent Lifecycle.
3. Verify a second non-owner account receives HTTP 403.
4. Verify logged-out requests receive HTTP 401.
5. Verify internal task-runner and existing lifecycle actions still work.
6. Only then consider merging and deploying this PR.

This PR does not change production environment variables, Supabase data, branch protection, or deployment state.