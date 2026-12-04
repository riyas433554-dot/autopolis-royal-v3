# API Access and RLS Policy Matrix — Initial Source Audit

**Audit baseline:** `main` at `727ac917d4e73b0c29bee830553ddc4d1392715b`  
**Date:** 2026-12-04  
**Scope:** Read-only source inspection. No application behavior, database schema, policies, production data, secrets, or hosting settings changed.

## Executive finding

The current API surface is not ready for blanket RLS policies or a blanket "authenticated users may write" rule. The frontend has a Supabase Auth session context, but the inspected API handlers generally use the server-side Supabase client and do not validate the caller's Supabase access token. A separate owner lifecycle token protects selected high-impact operations only.

The current source therefore mixes:
- public/read-oriented endpoints,
- guest/community interaction endpoints,
- city-wide administrative mutations,
- owner-only lifecycle and publishing operations,
- company-scoped data that has no verified user-to-company ownership mapping in the inspected code.

**Do not enable policies based on guessed roles or numeric company IDs.** First define a trusted identity-to-tenant mapping and explicitly preserve guest/public behavior where intended.

## Evidence-based route sample

| Route | Methods observed | Current protection observed in handler | Preliminary data class | Risk / required decision |
|---|---|---|---|---|
| `/api/agents` | GET, POST, PUT | No caller auth check in inspected handler | City-wide agent registry; mutations | POST/PUT can mutate shared agent state. Decide public visitor vs signed-in operator vs owner permissions. |
| `/api/companies` | GET, POST, PUT | No caller auth check | Company registry and simulated treasury | Company creation and token-budget actions are privileged city mutations; no company ownership check. |
| `/api/members` | GET, POST, PUT, DELETE (advertised) | No caller auth check in inspected handler | Company membership | Membership changes can alter company composition; require trusted company-scoped authorization. |
| `/api/tasks` | GET, POST, PUT, DELETE (advertised) | Owner lifecycle token only for selected video configuration fields; ordinary task writes are not protected by that check | Operational work queue | Task creation/updates can affect shared operations; define who may enqueue, assign, cancel, or change state. |
| `/api/activity` | GET, POST | No caller auth check | City activity feed | Public read may be intended; write should be server-generated or explicitly authorized. |
| `/api/messages` | GET, POST, PUT | No caller auth check; conversation ID is caller-supplied | Conversation content | IDOR risk: caller-supplied conversation ID is not tied to authenticated participant in handler. |
| `/api/bookmarks` | GET, POST | No caller auth check; GET defaults identity to `guest`, POST accepts `user_email` | User preference | Caller-controlled email is not a trustworthy identity boundary. |
| `/api/clients` | GET, POST, PUT, DELETE | No caller auth check in inspected handler | Leads / client pipeline | Contains business/contact records and status changes; must be restricted by trusted role/tenant. |
| `/api/posts` | GET, POST, PUT, DELETE | No caller auth check in inspected handler | Social content | Draft/edit/delete and public engagement need separate authorization rules. |
| `/api/scheduled` | GET, POST, PUT, DELETE | No caller auth check in inspected handler | Scheduled publishing | Scheduling/canceling publication is a privileged action; must not be exposed as generic authenticated write. |
| `/api/outputs` | GET, POST, PUT | Owner token required for draft content retrieval and submit-for-review; public statuses are readable; other mutations need separate review | Deliverables / company content | Public-vs-private content boundary exists, but company ownership is not enforced by user identity in handler. |
| `/api/connected` | GET, POST, DELETE | Owner lifecycle token required for connect/disconnect mutations; GET exposes provider/account metadata and env-presence flags | Connected account metadata | Owner-only mutation is explicit; review whether configuration metadata is safe for public visitors. |
| `/api/agent-run` | POST | Owner lifecycle token required | Agent execution | High-impact execution is owner-token gated; retain server-side gate and do not replace with generic authenticated access. |
| `/api/youtube-publish` | POST | Owner lifecycle token required | External publishing | High-impact external side effect; retain explicit owner authorization and publishing safeguards. |
| `/api/lifecycle` | GET, POST | Owner lifecycle token required for POST | Agent lifecycle administration | Preserve owner-only mutation. Review whether GET reveals internal roster/lifecycle data. |

This is an initial sample, not a complete route-by-route sign-off. The repository contains additional API handlers that still need classification, including OAuth callbacks, render callbacks, deliverable downloads, ECC import, execution reports, and retry/queue endpoints.

## Cross-cutting findings

1. **Server-side service client bypasses end-user RLS identity.** The API uses `api/db-client.js` for server-side Supabase access. RLS policies alone will not authorize end users if handlers continue to execute all queries with a service-role client; route handlers must validate the user and enforce object-level access, or deliberately use a user-scoped client.
2. **Auth helper is not yet integrated.** The standalone `api/auth-guard.js` work exists on draft PR #113, not on this main baseline. It validates the token through Supabase Auth and trusts only server-controlled `app_metadata.role`; it does not itself enforce route permissions or ownership.
3. **Frontend session presence is not backend authorization.** `src/contexts/AuthContext.tsx` loads and listens for Supabase sessions. That does not prove every API request forwards a token or that handlers validate it.
4. **Guest identity is currently caller-controlled in at least one path.** `/api/bookmarks` defaults to the literal `guest` and accepts `user_email`; this is not safe as an ownership key.
5. **Conversation ownership is not established in the inspected message handler.** The handler filters by supplied `conversation_id` but does not verify the caller is a participant.
6. **Owner lifecycle token is a separate trust domain.** Do not collapse it into ordinary user roles without an explicit security design.

## Proposed access classes (design only; not yet approved)

| Class | Intended capability | Enforcement requirement |
|---|---|---|
| Public visitor | Read explicitly public city/social/library content; optionally submit narrowly scoped public interactions | Allowlist read endpoints/fields; rate-limit and validate writes; no private IDs or draft content |
| Authenticated user | Own profile, own bookmarks, own conversations, explicitly permitted interactions | Verify Supabase access token on every API request; bind records to immutable `auth.uid()` or a server-created identity mapping |
| Company member | Read/update only records belonging to a company where membership is verified and active | Trusted `auth.uid() -> membership -> company_id` relation; check on every object read/write |
| Company owner | Manage company settings, members, budgets, and private deliverables for owned company | Explicit owner relation and object-level authorization; never trust body-supplied `company_id` alone |
| City operator/admin | City-wide registry, Academy, dispatch, agent lifecycle and operations | Server-controlled role claim or separate owner credential, plus audited high-impact actions |
| Renderer/service callback | Only the exact callback/queue operation assigned to that service | Dedicated secret/signature, replay protection, narrow payload and idempotency; never generic user auth |
| OAuth callback | Complete one-time state-bound provider callback | Existing state verification, strict redirect/provider binding, no user-supplied tenant authority |

These classes are a proposal for review, not claims about the current product's approved roles.

## Required decisions before writing RLS policies

- Decide whether the product is single-owner city software or a multi-tenant company platform, and which screens/routes are genuinely public.
- Define the canonical user-to-company ownership/membership table and its source of truth. Do not infer this from company numeric IDs, email strings, or demo rows.
- Decide how guest bookmarks/comments/reviews work. If guest writes are required, use a constrained anonymous identity or server-issued capability rather than caller-supplied email.
- Define conversation participant ownership and backfill/repair rules before protecting `messages` and `conversations`.
- Separate public content from private drafts and internal operational data at the API field-selection level.
- Inventory every API handler and every RPC/function caller, including workers and OAuth/render callbacks, before applying table policies.
- Test both allowed and denied cases for each role, plus unauthenticated and guest flows.

## Safe next implementation sequence

1. Complete a full API handler inventory with method, table/RPC, side effect, caller, and current auth gate.
2. Trace frontend callers and classify routes as public, guest, authenticated, company member/owner, city admin, or service callback.
3. Write an approved identity/ownership schema proposal with no production DDL.
4. Build disposable-database RLS tests for each table and role, including negative cross-company and IDOR cases.
5. Integrate route-level auth only after guest compatibility and object ownership tests exist.
6. Apply production changes only after backup/restore validation and explicit owner approval.

## Explicit non-actions

- No RLS policies were created or changed.
- No production SQL or data was modified.
- No Render, Supabase project settings, secrets, or deployments were changed.
- No route behavior was changed.
