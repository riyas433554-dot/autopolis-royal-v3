# API authorization audit — 2026-12-03

Project: Autopolis Royal V3
Branch reviewed: `main` at `727ac917d4e73b0c29bee830553ddc4d1392715b`
Status: **SOURCE REVIEW FINDING / NO CODE CHANGES TO RUNTIME**

## Critical architecture fact

- Browser client `src/lib/supabase.ts` initializes Supabase with `VITE_SUPABASE_ANON_KEY`.
- Backend `api/db-client.js` initializes Supabase with `SUPABASE_SERVICE_ROLE_KEY`.
- `server.js` dynamically exposes the `api/*.js` handlers as public `/api/<name>` routes.
- The service-role key bypasses RLS. Therefore every backend handler must authenticate and authorize the caller before it uses the service-role client. RLS policies alone cannot repair missing API authorization.

## Frontend auth propagation gap

- `src/contexts/AuthContext.tsx` loads the Supabase session and exposes `user`/ `session` to React.
- `src/lib/api.ts` sends JSON requests to `/api/*` but does not attach the session access token in an Authorization header.
- `src/App.tsx` uses the signed-in user for the header/profile display, but the inspected route tree is not wrapped in an authentication guard. Guest browsing is explicitly supported, and registration is open in `LoginPage`.
- The inspected auth context exposes no application role/owner authorization state. A read-only Auth catalog count found 1 Auth user and zero users with trusted `app_metadata.role` claims; no owner/admin authorization mapping is currently demonstrated. Do not infer the sole user is an owner without a verified identity/ownership mapping.
- Therefore, simply adding a server-side `requireUser` middleware would break current frontend API calls until token propagation and login/route behavior are updated together.

## Routes with no caller-authentication/owner check found in source review

The following handlers were inspected and no Supabase user-token verification or owner/admin-token gate was found in the handler:

- `/api/activity` — GET/POST
- `/api/agents` — GET/POST/PUT
- `/api/awards` — GET/POST
- `/api/bookmarks` — GET/POST
- `/api/buildings` — GET
- `/api/clients` — GET/POST/PUT/DELETE
- `/api/comments` — GET/POST
- `/api/companies` — GET/POST/PUT
- `/api/dispatch` — GET/POST/PUT
- `/api/members` — GET/POST/PUT/DELETE
- `/api/messages` — GET/POST/PUT
- `/api/notifications` — GET/PUT
- `/api/posts` — GET/POST/PUT/DELETE
- `/api/profiles` — GET/PUT
- `/api/resources` — GET/POST/DELETE
- `/api/reviews` — GET/POST
- `/api/scheduled` — GET/POST/PUT/DELETE
- `/api/tasks` — GET/DELETE; POST/PUT only owner-gate selected video configuration and preview acceptance fields, not the general task operations
- `/api/treasury` — GET

These handlers also configure permissive CORS (`Access-Control-Allow-Origin: *`) in the source reviewed. CORS is not authentication, but broad origins increase exposure of browser-accessible endpoints.

## Existing protected routes (not a blanket pass)

The source review found explicit token checks in selected paths:
- `/api/agent-run`, `/api/lifecycle`, `/api/eccimport`, `/api/execution-report`, `/api/video-render-retry`, `/api/youtube-publish` use the lifecycle owner token.
- `/api/connected` gates connect/disconnect operations.
- `/api/video-render-callback` uses a renderer callback token.
- `/api/video-render-storage` uses a renderer token.
- `/api/outputs`, `/api/deliverable-files`, and `/api/download-deliverable` have operation-specific privacy/owner checks.

These still need operation-by-operation review; the presence of an `isOwner` helper alone is not proof that every branch is protected.

## Risk

A caller able to reach an unguarded API route may be able to read or mutate data through the server's service-role client even though direct anon/authenticated table reads are blocked by RLS. This is a code-level authorization gap. No live endpoint exploitation or data access test was performed, and no breach is asserted.

## Correct remediation design

1. Inventory every frontend call to `/api/*` and identify which routes are intentionally public read-only.
2. Implement shared middleware:
   - `requireUser`: extract Bearer access token and validate it with Supabase Auth `getUser(token)`; never trust an unverified JWT payload.
   - `requireOwner`: additionally validate an owner/admin role stored in trusted server-controlled `app_metadata`, or use the existing lifecycle owner token only for service-to-service/owner-only operations.
   - `requireRenderer`: retain separate callback/storage token validation for worker callbacks.
3. Default every mutation route to authenticated authorization. Use explicit route/action allowlists for public read-only resources.
4. For each table, authorize ownership/company membership in the server before using the service-role client. Do not treat a client-supplied company_id, agent_id, profile id, or role as proof of access.
5. Keep OAuth callbacks public only with one-time state verification; keep health check minimal and free of secrets/data.
6. Replace wildcard CORS with an explicit allowed-origin list after identifying actual app origins. Do not treat CORS as a substitute for authentication.
7. Add automated unauthenticated/unauthorized tests for every route and positive tests for allowed roles. Run all current frontend flows against the test environment before rollout.

## Rollout constraints

- No runtime code was modified in this audit.
- Do not hotfix all routes with a global auth gate until frontend session-token propagation is mapped; that could lock out the UI and worker callbacks.
- Do not deploy or rotate service credentials as part of this PR.
- Fix this in a dedicated tested PR after backup/restore verification and route inventory. Production deployment requires explicit approval.

## Follow-up verification — route dispatch and worker boundaries

Reviewed the exact `server.js` handlerFiles list at the same main commit. The server has a fixed allowlist of handler names and dispatches each as `/api/<handler>` (plus the two explicit OAuth callback paths); it does not dynamically import arbitrary path input. The allowlist still exposes all listed handlers without a shared authentication middleware. The list includes 32 handlers, including `bootstrap` and `video-render-queue`, which were not in the earlier unauthenticated-route summary.

Additional route findings:

- `/api/bootstrap` is an unauthenticated GET. It uses the service-role client to iterate over a fixed table list and returns table existence plus exact row counts, including operational tables such as `connected_accounts`, `agent_runs` and lifecycle tables. It does not return row contents or credentials in the inspected implementation. Treat this as unnecessary metadata disclosure: either require owner auth or replace it with a minimal public readiness response that exposes no per-table counts.
- `/api/video-render-queue` delegates to `api/video-render-queue-core.js`. The core handler requires `VIDEO_RENDERER_TOKEN` for POST actions (`claim`, `heartbeat`, `ack`) and uses constant-time token comparison. This is a service-to-service protected route, not an unauthenticated route.
- `/api/oauth/meta/callback` and `/api/oauth/youtube/callback` are intentionally public callback endpoints. They require a state and code, hash the state, and consume it through the one-time `consume_oauth_state` RPC before storing provider tokens. Keep these public only with the existing one-time state/expiry/replay checks covered by automated tests.
- `/api/agent-run` requires `AUTOPOLIS_LIFECYCLE_ADMIN_TOKEN` before task execution. `/api/eccimport` and `/api/execution-report` use the same owner/admin token boundary. `/api/lifecycle` also has an owner gate; its GET is not a public data read.
- The frontend helper in `src/lib/api.ts` is only a generic JSON fetch wrapper. It does not attach `session.access_token`, and no refresh/retry behavior is implemented there. The auth context currently exposes the session to React, but that alone does not authenticate backend calls.

## Updated remediation sequencing

1. First define the trust model: public visitor, authenticated user, company member, owner/admin, and renderer/service identities. The existing data model has no demonstrated per-user ownership key on several core entities, so do not assume that a valid Supabase user automatically grants access to every company/task/agent.
2. Implement and test session-token propagation in the shared frontend API client before enforcing `requireUser` on user-facing routes. Preserve public read-only views only through an explicit method-and-resource allowlist.
3. Keep owner/admin and renderer tokens as separate service identities. Do not accept a renderer token as a user token or vice versa.
4. Remove or minimize the `/api/bootstrap` per-table counts. Keep OAuth callbacks as narrowly scoped, one-time state-validated exceptions.
5. Add route matrix tests for every method in the server allowlist: missing token, invalid token, valid user, wrong company, valid owner, valid renderer, and public read-only where explicitly allowed. Verify OPTIONS behavior and CORS separately.
6. Only after the identity and ownership mapping exists should code changes begin on a dedicated branch. Do not introduce a global auth gate before frontend compatibility tests.

## CI evidence for this audit PR

For PR #108 head `0516d96365fc954c0cbe1e191b15d06419044a1b`:
- Autopolis CI run `47121552038` failed in the Lint step. Unit tests and Render worker tests passed; production build was skipped because lint failed. The log reports 111 existing lint findings (105 errors, 6 warnings), including `no-explicit-any`, `@ts-ignore` ban-ts-comment, and `no-empty` findings. Since this PR changes documentation only, these failures are not caused by its three Markdown files; this is a repository baseline issue, not a green CI result.
- Autopolis Build Verify run `47121552076` passed all listed steps, including npm tests, durable queue/media acceptance lint, VoiceStudio pytest, server JavaScript syntax, and `npm run build`.
- These results do not verify production authorization behavior and do not make this PR merge-ready.

## Object-level authorization review — high-risk examples

A second pass inspected the exact handler bodies and the frontend callers. These are concrete authorization gaps, not merely missing generic middleware:

- `/api/messages`: GET returns all conversations when no conversation_id is supplied and returns all messages for a supplied conversation_id. POST inserts into any supplied conversation_id; PUT marks any supplied conversation as read. No participant identity or membership check is performed.
- `/api/notifications`: GET returns the latest 50 notifications globally; PUT can mark a selected notification read or mark every unread notification read. There is no user/owner scoping.
- `/api/profiles`: GET returns all profiles; PUT fetches and updates a profile by client-supplied id, including name/bio and follower counts, without proving the caller owns that profile.
- `/api/bookmarks`: GET and POST use caller-supplied `user_email` (or the shared `guest` fallback) as the bookmark namespace. It is not bound to a verified Supabase user, so one caller can query/toggle another email's bookmarks if the address is known.
- `/api/posts`: GET lists posts; POST can create posts with client-supplied author identity and draft flag; PUT can change content/draft status or counters for any supplied post id; DELETE deletes by supplied post id. No author/owner check exists.
- `/api/scheduled`: GET lists all scheduled posts; POST creates records; PUT changes status/schedule by id; DELETE removes by id. No owner boundary exists.
- `/api/dispatch`: POST can create a dispatch item and PUT can mark it done or create a queued task by dispatching an item. No owner gate exists.
- The frontend actually calls these routes from normal pages. It sends no Supabase access token through the shared `api()` helper. A few owner-only screens manually send the lifecycle token for selected actions, but that does not protect the other calls.

Impact: the service-role API currently treats client-supplied IDs/emails as authority for several user-facing records. The most urgent fixes are conversation/notification/profile isolation and restricting mutations to trusted roles. This is stronger than a generic CORS issue. No live exploitation was performed.

## Required authorization matrix additions

Before implementation, add tests that specifically prove:
- A user cannot read or write another user's conversation, message, notification, profile, or bookmark.
- A user cannot edit/delete another author's post or scheduled post.
- A non-owner cannot create/dispatch global work items or create companies, hire agents, modify treasury-related state, or mutate global resources.
- Guest mode can access only explicitly approved public reads and guest-safe social actions; it must not silently inherit owner permissions.
- Client-supplied `user_email`, `author_name`, `profile id`, `conversation_id`, `company_id`, and row IDs never substitute for server-verified identity and membership.
