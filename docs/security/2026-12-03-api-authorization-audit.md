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
