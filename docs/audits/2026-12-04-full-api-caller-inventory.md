# Full API Handler and Frontend Caller Inventory

**Baseline:** `main` at `727ac917d4e73b0c29bee830553ddc4d1392715b`  
**Related design audit:** [API Access and RLS Matrix](./2026-12-04-api-access-rls-matrix.md)  
**Date:** 2026-12-04  
**Scope:** Static source inventory of all 48 JavaScript files under `api/` and all 23 TypeScript/JavaScript files under `src/`. No runtime behavior or production state changed.

## Coverage

- 48/48 `api/*.js` files enumerated from the Git tree.
- 23/23 application source files enumerated from the Git tree.
- All API modules inspected for direct Supabase `.from(...)` access, HTTP method branches, and visible token guards.
- All frontend source files inspected for literal `/api/*` endpoint references.
- Helper modules are distinguished from HTTP handlers; a file under `api/` is not automatically a public route.

## API inventory

| File | Direct data / external surface | Observed access gate | Frontend caller / status |
|---|---|---|---|
| `activity.js` | `activity` | No caller auth gate observed | Operations, Buildings, CityHome |
| `agent-run.js` | tasks, lifecycle profiles, company members, agents, connected accounts, agent runs, outputs, activity, render jobs | Owner lifecycle token | AgentTaskRunner |
| `agent-tools.js` | Storage `autopolis-media`, resources, tasks | Internal agent tool; sends owner token to API calls | Worker/internal, not a direct page route |
| `agents.js` | agents, lifecycle profiles/events, posts, activity | No caller auth gate observed | Agents, Operations, Buildings, CityHome, AgentModal |
| `awards.js` | awards, outputs, reviews, companies, treasury, posts, activity, notifications | No caller auth gate observed | Economy |
| `bookmarks.js` | bookmarks | No caller auth gate; caller-supplied `user_email` / guest fallback | Social |
| `bootstrap.js` | Table existence/count probes | No caller auth gate observed | UI bootstrap check |
| `buildings.js` | buildings | Read-only GET; no caller auth gate | Buildings, Operations, Agents, CityHome |
| `clients.js` | client leads, deals, companies, treasury, posts | No caller auth gate observed | Clients |
| `comments.js` | comments | No caller auth gate; guest author name accepted | Social |
| `companies.js` | companies, treasury, posts, activity | No caller auth gate observed | Clients, Economy, Operations |
| `company-output.js` | Deliverable type / classification helpers | Not an HTTP handler | Imported helper |
| `connected.js` | connected accounts | Owner lifecycle token on connect/disconnect; GET needs field-level review | AgentTaskRunner, Misc |
| `db-client.js` | Server Supabase client configuration | Not an HTTP handler | Imported by server routes |
| `db-wake.js` | Database wake/health helper | No direct table access | Utility endpoint/helper; no page caller found in literal scan |
| `deliverable-files.js` | outputs and source-file lookup | Owner token for private draft source files | Economy |
| `dispatch.js` | dispatch inbox, activity, tasks | No caller auth gate observed | Economy |
| `download-deliverable.js` | outputs and downloadable package | Owner token for private task-linked outputs | Economy |
| `ecc-roster.js` | Pure roster construction | Not an HTTP handler | Imported by ECC import |
| `eccimport.js` | buildings + ECC archive import | Lifecycle admin token | ECCWorkflow |
| `execution-report.js` | companies, agents, lifecycle profiles, members, tasks, outputs, social publish jobs | Owner lifecycle token | Internal/reporting; no direct page literal found |
| `game-preview.js` | HTML preview validation/CSP helper | Not an HTTP handler | Imported helper |
| `lifecycle.js` | lifecycle profiles, agents, training cycles | Owner lifecycle token for mutation path | AgentTaskRunner, ECCWorkflow |
| `llm-runtime.js` | LLM provider configuration / response parsing | Not an HTTP handler | Imported helper |
| `media-acceptance.js` | Media/preview validation rules | Not an HTTP handler | Imported helper |
| `members.js` | company members, companies, posts, activity | No caller auth gate observed | Economy, ECCWorkflow |
| `messages.js` | messages, conversations | No caller auth gate; conversation ID is supplied by request | Social |
| `notifications.js` | notifications | No caller auth gate; GET and read-state update | App, Misc |
| `oauth.js` | connected accounts + external OAuth provider | OAuth state/code flow; user/tenant binding needs dedicated review | Google auth flow; no literal page endpoint found in scan |
| `outputs.js` | outputs, companies, activity, reviews, treasury, posts, notifications | Owner lifecycle token protects draft retrieval / submit / publish paths; review each branch | Economy |
| `posts.js` | posts | No caller auth gate observed | Social, Manage, Misc |
| `preview-url-verifier.js` | Preview URL allowlist / verification helper | Not an HTTP handler | Imported helper |
| `profiles.js` | profiles | No caller auth gate; PUT uses request-supplied profile ID | Social, Misc |
| `resources.js` | resources, activity | No caller auth gate observed | Economy |
| `reviews.js` | reviews, outputs | No caller auth gate; guest reviewer name accepted; draft output blocked | Economy |
| `scheduled.js` | scheduled posts | No caller auth gate observed | Manage |
| `tasks.js` | tasks, connected accounts, companies, agents, render jobs | Owner token protects video account/reference configuration and media-preview pass; ordinary task operations need policy | Operations, Buildings, CityHome, Misc, AgentTaskRunner |
| `treasury.js` | treasury transactions | Read-only GET; no caller auth gate | Economy |
| `video-render-callback.js` | tasks, render jobs, connected accounts; calls YouTube publisher | Renderer callback token | Renderer service callback |
| `video-render-queue-core.js` | RPC-backed render queue | Dedicated renderer token, constant-time comparison | Imported by queue route |
| `video-render-queue.js` | Queue handler wrapper | Uses queue-core renderer-token gate | Worker/renderer |
| `video-render-retry.js` | tasks, render jobs | Owner lifecycle token | Internal/owner action; no literal page endpoint found |
| `video-render-storage.js` | Supabase Storage signed URLs | Dedicated renderer token | Renderer worker |
| `video-renderer.js` | Render provider integration / helpers | Not an HTTP handler | Imported helper |
| `video-task-routing.js` | Pure video task input/routing helper | Not an HTTP handler | Imported helper |
| `youtube-publish.js` | tasks, connected accounts, render jobs, social publish jobs; external YouTube API | Owner lifecycle token for publish endpoint | Internal owner action; no literal page endpoint found |
| `artifact-utils.js` | Artifact path/content validation | Not an HTTP handler | Imported helper |

**Interpretation:** “No caller auth gate observed” means the inspected handler did not validate a Supabase user token or a route-specific owner/service token in its request path. It does not prove that an upstream gateway or deployment rule provides protection; no such upstream guarantee is assumed here.

## Frontend caller map

Literal `/api/*` references were found in these UI sources:

| Frontend file | Endpoint families observed |
|---|---|
| `src/App.tsx` | notifications |
| `src/components/AgentModal.tsx` | agents |
| `src/components/AgentTaskRunner.tsx` | tasks, lifecycle, connected accounts, agent-run |
| `src/components/ECCWorkflow.tsx` | lifecycle, companies, ECC import |
| `src/pages/Agents.tsx` | agents, buildings |
| `src/pages/Buildings.tsx` | buildings, agents, tasks, activity |
| `src/pages/CityHome.tsx` | buildings, agents, tasks |
| `src/pages/Clients.tsx` | clients, companies |
| `src/pages/Economy.tsx` | companies, members, agents, buildings, outputs, dispatch, reviews, resources, deliverable files/download, awards, treasury |
| `src/pages/Manage.tsx` | scheduled posts, posts |
| `src/pages/Misc.tsx` | buildings, posts, tasks, agents, notifications, profiles, connected accounts |
| `src/pages/Operations.tsx` | buildings, agents, tasks, activity, companies |
| `src/pages/Social.tsx` | posts, profiles, messages, bookmarks, comments |
| `src/components/ui.tsx` | bootstrap |

Files without literal endpoint references may still call shared helpers or receive props; this table records literal source matches, not runtime network tracing. The Google OAuth helper and API wrapper require separate call-chain review.

## Auth/session and OAuth call-chain trace

The central browser API wrapper and auth context were inspected directly:

- `src/contexts/AuthContext.tsx` calls `supabase.auth.getSession()` and subscribes to `onAuthStateChange`. It stores `user` and `session` in React context.
- `src/lib/api.ts` currently calls `fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts?.headers || {}) } })`. It does **not** read the Supabase session and does **not** attach `Authorization: Bearer <access_token>` automatically.
- `src/lib/supabase.ts` creates the browser client with the public anon key. That is expected, but it does not confer identity on separate server-side requests unless the session token is explicitly forwarded.
- `api/db-client.js` creates the server client using `SUPABASE_SERVICE_ROLE_KEY`. Queries through that client bypass end-user RLS identity. The standalone auth helper on draft PR #113 is not integrated into route handlers on main.
- Consequence: simply inserting `requireUser(req)` into routes would reject ordinary browser API calls until the wrapper/callers are deliberately updated. Conversely, adding token forwarding alone does not solve object ownership or role checks.

OAuth has two distinct flows and must not be conflated:
- `connected.js` requires the owner lifecycle token to start provider linking or disconnect an account. It creates a random 32-byte state, stores only its SHA-256 hash through `create_oauth_state`, and sends the raw state to Meta/Google.
- `oauth.js` callback requires GET, hashes the returned state, and calls `consume_oauth_state`; callback processing is rejected if state is expired or already consumed. This is a useful single-use CSRF control and must be preserved in any auth refactor.
- `src/lib/googleAuth.ts` is a separate Google sign-in flow: it creates a browser popup URL and calls `supabase.auth.setSession()` on the returned access/refresh tokens. Its base64-encoded state includes origin/app name/Supabase URL/anon key; it is not the connected-account OAuth state flow.
- Provider-account linking writes encrypted tokens through the `store_oauth_tokens` RPC and server-side `connected_accounts` records. The callback must remain bound to the initiating owner/account context; the current static inspection did not establish an end-user/company binding for those rows.

**Critical blocker:** current browser API requests do not automatically carry the Supabase access token. The next auth implementation must explicitly add token propagation (with guest behavior retained) and tests before route auth is enforced. Do not silently turn every API call into an authenticated-only call.

**Existing isolated fix:** draft PR #110 already contains a candidate implementation in `src/lib/api-auth.js` and `src/lib/api.ts`. Its helper attaches the Supabase bearer token only to same-origin `/api/*` requests, keeps guest requests tokenless when no session exists, and preserves explicit Authorization headers (including owner/renderer credentials). The patch includes seven focused unit tests. The PR is unmerged; this audit does not treat its code as present on main or as route authorization. It should be reviewed together with the route matrix and guest-flow regression tests before integration.

## Cross-cutting security facts to preserve

1. The API routes import a shared server Supabase client. A service-role server client does not automatically inherit the browser user's RLS identity. Route-level authorization and object-level ownership checks remain necessary.
2. `src/contexts/AuthContext.tsx` establishes browser auth state. The existence of a frontend session is not proof that every API route verifies the access token.
3. `src/lib/api.ts` is the central API wrapper and must be audited for every call path, token forwarding, guest mode, and explicit owner/renderer header behavior before changing it.
4. Existing trust domains are distinct: Supabase user session, owner lifecycle token, lifecycle admin token, renderer callback token, renderer queue/storage token, OAuth state. Keep these separate unless an explicit threat model justifies consolidation.
5. Several guest/social routes intentionally accept public content (comments/reviews) or caller-supplied labels. A future guest design must preserve intended public participation without treating display names/emails as identity.
6. Internal endpoints and callbacks must not be exposed as ordinary authenticated-user capabilities merely because a user is signed in.

## Authorization test matrix to implement after policy decisions

For every data-bearing route and table, tests must include:
- no token: public read only where explicitly approved; all private reads/writes denied;
- invalid/expired token: denied, with no data mutation;
- authenticated user A: own profile/bookmark/conversation access only;
- authenticated user B: cross-user IDs denied (IDOR negative tests);
- company member A: own active company scope only;
- company member B: cannot read/write company A objects;
- former/inactive member: denied after membership revocation;
- company owner: only explicitly approved owner-level actions for their company;
- city admin/operator: city-wide permissions only from server-trusted role assignment;
- owner lifecycle token: only legacy high-impact operations explicitly designated for it;
- renderer token: only assigned queue/storage/callback operations; replay/idempotency tested;
- guest flows: public reads and allowed comments/reviews continue to work without exposing drafts or private metadata.

These are required scenarios, not claims that the current application has these roles or ownership relations.

## Blocking decisions / evidence still missing

- Canonical identity model: single owner versus multi-company tenancy; who can create users and assign roles.
- Canonical company membership relation tied to immutable Supabase Auth user UUIDs. Existing `company_members` rows and email/name fields are not accepted as verified ownership without a reviewed mapping/backfill.
- Conversation participant mapping and safe backfill for existing conversations/messages.
- Guest identity strategy and rate limiting for comments, reviews, bookmarks, and public interactions.
- Which company content is public after review versus private drafts; exact field allowlists for public reads.
- Whether owner lifecycle credentials remain the only owner authority or are migrated to a server-controlled role claim.
- Every RPC, storage bucket policy, worker callback, OAuth state transition, and API caller must be included before production RLS is enabled.

## Next safe sequence

1. Review this inventory and settle the identity/tenant model from product facts, not inferred numeric IDs.
2. Implement and test deliberate session-token propagation in `src/lib/api.ts`, preserving explicit owner/renderer headers and guest mode; preserve the single-use connected-account OAuth state flow.
3. Design additive identity mapping and ownership constraints on paper, including migration/backfill/rollback.
4. Build disposable PostgreSQL tests for policy outcomes and cross-tenant denial.
5. Integrate auth helper into routes in isolated PRs with per-route tests.
6. Apply production RLS only after backup/restore rehearsal and explicit approval.

## Explicit non-actions

No app code, migrations, RLS policies, database records, Supabase settings, Render settings, secrets, merges, or deployments changed.
